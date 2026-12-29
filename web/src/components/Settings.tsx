import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'

import {
  createDrive,
  createMediaType,
  deleteDrive,
  deleteMediaType,
  EXPORT_CSV_URL,
  EXPORT_JSON_URL,
  importBackupJson,
  updateDrive,
  updateMediaType,
  type Bootstrap,
  type Drive,
  type ImportMode,
  type ImportResult,
  type MediaType,
} from '../api'
import { suggestPath } from '../archival'
import { ConfirmDialog, ErrorNote, useAction } from './ui'

type Props = {
  bootstrap: Bootstrap
  onRefresh: () => void
}

export function Settings({ bootstrap, onRefresh }: Props) {
  const sampleDrive = bootstrap.drives.find((d) => d.isDefault) ?? bootstrap.drives[0]
  return (
    <section className="stack">
      <DrivesSection drives={bootstrap.drives} onRefresh={onRefresh} />
      <MediaTypesSection mediaTypes={bootstrap.mediaTypes} sampleDrive={sampleDrive} onRefresh={onRefresh} />
      <BackupRestoreSection onRefresh={onRefresh} />
    </section>
  )
}

function BackupRestoreSection({ onRefresh }: { onRefresh: () => void }) {
  const [mode, setMode] = useState<ImportMode>('merge')
  const [result, setResult] = useState<ImportResult | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { busy, error, setError, run } = useAction()

  async function doImport(file: File, chosenMode: ImportMode) {
    setResult(null)
    const res = await run(() => importBackupJson(file, chosenMode))
    if (res) {
      setResult(res)
      onRefresh()
    }
  }

  function onFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (mode === 'replace') {
      setPendingFile(file)
    } else {
      void doImport(file, 'merge')
    }
  }

  const fmt = (label: string, c: { imported: number; skipped: number; invalid?: number }) =>
    `${label}: ${c.imported} added, ${c.skipped} skipped${c.invalid ? `, ${c.invalid} invalid` : ''}`

  return (
    <div className="card stack-sm">
      <h2>Backup &amp; Restore</h2>
      <p className="muted">
        Export a versioned JSON backup of your entire catalog (drives, media types, groups, member history, artists, and media).
        Importing automatically migrates older backup versions forward to the current schema inside one atomic transaction.
      </p>

      <div className="row">
        <a className="btn primary" href={EXPORT_JSON_URL} download>Download Full Backup (JSON)</a>
        <a className="btn" href={EXPORT_CSV_URL} download>Export Media Table (CSV)</a>
      </div>

      <div className="roster-box stack-sm">
        <h3>Import / Migrate from JSON Backup</h3>
        <div className="row">
          <div className="seg" role="radiogroup" aria-label="Import mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'merge'}
              className={mode === 'merge' ? 'on' : ''}
              onClick={() => setMode('merge')}
              disabled={busy}
            >
              Merge (keep existing)
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'replace'}
              className={mode === 'replace' ? 'on' : ''}
              onClick={() => setMode('replace')}
              disabled={busy}
            >
              Replace all (full restore)
            </button>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label="Import JSON backup file"
            onChange={onFilePicked}
          />
          <button
            type="button"
            className={mode === 'replace' ? 'btn danger' : 'btn'}
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {busy ? 'Importing...' : mode === 'replace' ? 'Choose JSON to Restore...' : 'Choose JSON to Merge...'}
          </button>
        </div>
        <span className="hint">
          {mode === 'merge'
            ? 'Merge matches drives, media types, groups, and artists by name/slug and skips exact duplicates.'
            : 'Replace all clears the current catalog first and restores the backup atomically (rolls back if anything fails).'}
        </span>

        {error && <ErrorNote error={error} />}

        {result && (
          <div className="note ok" role="status">
            <div>
              <strong>
                Import complete ({result.mode}
                {result.sourceVersion < result.migratedTo
                  ? `, migrated v${result.sourceVersion} → v${result.migratedTo}`
                  : `, v${result.migratedTo}`}
                )
              </strong>
              <ul className="dup-list">
                <li>{fmt('Drives', result.drives)}</li>
                <li>{fmt('Media Types', result.mediaTypes)}</li>
                <li>{fmt('Groups', result.groups)}</li>
                <li>{fmt('Artists', result.artists)}</li>
                <li>{fmt('Memberships', result.memberships)}</li>
                <li>{fmt('Media', result.media)}</li>
              </ul>
            </div>
            <button type="button" className="btn small" onClick={() => setResult(null)}>Dismiss</button>
          </div>
        )}
      </div>

      {pendingFile && (
        <ConfirmDialog
          title="Replace entire catalog?"
          message={
            <>
              This will delete all current drives, media types, groups, artists, and media entries, then restore from{' '}
              <strong>{pendingFile.name}</strong> in one transaction. Download a backup first if you want a safety copy.
            </>
          }
          confirmLabel="Replace all"
          onConfirm={async () => {
            await doImport(pendingFile, 'replace')
          }}
          onClose={() => setPendingFile(null)}
        />
      )}
    </div>
  )
}

function DrivesSection({ drives, onRefresh }: { drives: Drive[]; onRefresh: () => void }) {
  const [name, setName] = useState('')
  const [rootPath, setRootPath] = useState('')
  const [notes, setNotes] = useState('')
  const [editing, setEditing] = useState<Drive | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Drive | null>(null)
  const { busy, error, setError, run } = useAction()

  async function submit(e: FormEvent) {
    e.preventDefault()
    const ok = await run(async () => {
      if (editing) await updateDrive(editing.id, { name, rootPath, notes, isDefault: editing.isDefault })
      else await createDrive({ name, rootPath, notes })
      return true
    })
    if (ok) {
      setName('')
      setRootPath('')
      setNotes('')
      setEditing(null)
      onRefresh()
    }
  }

  async function toggleDefault(d: Drive) {
    const ok = await run(async () => {
      await updateDrive(d.id, { name: d.name, rootPath: d.rootPath, notes: d.notes, isDefault: !d.isDefault })
      return true
    })
    if (ok) onRefresh()
  }

  return (
    <div className="card stack-sm">
      <h2>Storage Drives (optional)</h2>
      <p className="muted">Configure external drives or NAS volumes so suggested paths include your drive prefix and you can filter by drive.</p>
      {error && <ErrorNote error={error} />}
      <form className="grid3" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span className="field-label">Drive Label</span>
          <input className="input" placeholder="e.g. Archive-01 or HDD-4TB" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          <span className="field-label">Path Prefix Override (optional)</span>
          <input className="input mono" placeholder="e.g. D: or /archive/hdd1" value={rootPath} onChange={(e) => setRootPath(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Notes (optional)</span>
          <input className="input" placeholder="Label, capacity, location..." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="row end span-all">
          {editing && (
            <button type="button" className="btn small" onClick={() => { setEditing(null); setName(''); setRootPath(''); setNotes('') }}>Cancel</button>
          )}
          <button type="submit" className="btn primary small" disabled={busy || !name.trim()}>
            {editing ? 'Update Drive' : '+ Add Drive'}
          </button>
        </div>
      </form>

      {drives.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Default</th>
              <th>Drive</th>
              <th>Path Prefix</th>
              <th>Notes</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {drives.map((d) => (
              <tr key={d.id}>
                <td data-label="Default">
                  <input
                    type="checkbox"
                    checked={d.isDefault}
                    disabled={busy}
                    aria-label={`Set ${d.name} as default drive`}
                    onChange={() => void toggleDefault(d)}
                  />
                </td>
                <td data-label="Drive"><strong>{d.name}</strong></td>
                <td data-label="Path Prefix" className="mono-path">{d.rootPath || d.name}</td>
                <td data-label="Notes">{d.notes || <span className="muted">—</span>}</td>
                <td>
                  <div className="actions">
                    <button type="button" className="btn small" onClick={() => { setEditing(d); setName(d.name); setRootPath(d.rootPath); setNotes(d.notes); setError(null) }}>Edit</button>
                    <button type="button" className="btn small danger" onClick={() => setDeleteTarget(d)}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete drive"
          message={<>Delete drive <strong>{deleteTarget.name}</strong>? Media entries assigned to it will remain indexed with no drive.</>}
          confirmLabel="Delete"
          onConfirm={async () => {
            await deleteDrive(deleteTarget.id)
            onRefresh()
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}

function MediaTypesSection({ mediaTypes, sampleDrive, onRefresh }: { mediaTypes: MediaType[]; sampleDrive?: Drive; onRefresh: () => void }) {
  const [label, setLabel] = useState('')
  const [slug, setSlug] = useState('')
  const [pathTemplate, setPathTemplate] = useState('{drive}/{media_type}/{group_or_artist}/{year}/')
  const [sortOrder, setSortOrder] = useState('100')
  const [editing, setEditing] = useState<MediaType | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MediaType | null>(null)
  const { busy, error, setError, run } = useAction()

  const preview = suggestPath({
    mediaType: { id: 0, slug: slug.trim() || 'sample', label, pathTemplate, sortOrder: 100, createdAt: '' },
    drive: sampleDrive ?? { id: 0, name: 'Drive1', rootPath: '', notes: '', isDefault: false, createdAt: '' },
    groups: [{ id: 1, name: 'TWICE', pathName: '', aliases: '', debutDate: '', disbandDate: '', notes: '', memberships: [], createdAt: '' }],
    primaryGroupId: 1,
    artists: [{ id: 1, name: 'Nayeon' }],
    year: 2024,
    language: 'kor',
  })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const orderNum = Number(sortOrder) || 100
    const ok = await run(async () => {
      if (editing) await updateMediaType(editing.id, { slug, label, pathTemplate, sortOrder: orderNum })
      else await createMediaType({ slug, label, pathTemplate, sortOrder: orderNum })
      return true
    })
    if (ok) {
      setLabel('')
      setSlug('')
      setPathTemplate('{drive}/{media_type}/{group_or_artist}/{year}/')
      setSortOrder('100')
      setEditing(null)
      onRefresh()
    }
  }

  return (
    <div className="card stack-sm">
      <h2>Media Types &amp; Path Templates</h2>
      <p className="muted">
        Supported template tokens: <code>{'{drive}'}</code>, <code>{'{media_type}'}</code>, <code>{'{language}'}</code>, <code>{'{group}'}</code>, <code>{'{group_or_artist}'}</code>, <code>{'{artist}'}</code>, <code>{'{year}'}</code>.
      </p>
      {error && <ErrorNote error={error} />}
      <form className="stack-sm" onSubmit={(e) => void submit(e)}>
        <div className="grid3">
          <label className="field">
            <span className="field-label">Label</span>
            <input
              className="input"
              placeholder="e.g. Fancam"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value)
                if (!editing && !slug) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
              }}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Folder Slug</span>
            <input className="input mono" placeholder="e.g. fancam" value={slug} onChange={(e) => setSlug(e.target.value)} required />
          </label>
          <label className="field">
            <span className="field-label">Sort Order</span>
            <input className="input mono" inputMode="numeric" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span className="field-label">Path Template</span>
          <input className="input mono" value={pathTemplate} onChange={(e) => setPathTemplate(e.target.value)} required />
          <span className="hint">Preview: <code className="mono-path">{preview}</code></span>
        </label>
        <div className="row end">
          {editing && (
            <button type="button" className="btn small" onClick={() => { setEditing(null); setLabel(''); setSlug(''); setPathTemplate('{drive}/{media_type}/{group_or_artist}/{year}/'); setSortOrder('100') }}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn primary small" disabled={busy || !label.trim() || !slug.trim()}>
            {editing ? 'Update Media Type' : '+ Add Media Type'}
          </button>
        </div>
      </form>

      <table className="table">
        <thead>
          <tr>
            <th>Label / Slug</th>
            <th>Path Template</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {mediaTypes.map((mt) => (
            <tr key={mt.id}>
              <td data-label="Label">
                <strong>{mt.label}</strong> <span className="badge muted-pill mono-path">{mt.slug}</span>
              </td>
              <td data-label="Path Template" className="mono-path">{mt.pathTemplate}</td>
              <td>
                <div className="actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => { setEditing(mt); setLabel(mt.label); setSlug(mt.slug); setPathTemplate(mt.pathTemplate); setSortOrder(String(mt.sortOrder)); setError(null) }}
                  >
                    Edit
                  </button>
                  <button type="button" className="btn small danger" onClick={() => setDeleteTarget(mt)}>Delete</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {deleteTarget && (
        <ConfirmDialog
          title="Delete media type"
          message={<>Delete media type <strong>{deleteTarget.label}</strong>? (Cannot delete if any media entries still use it.)</>}
          confirmLabel="Delete"
          onConfirm={async () => {
            await deleteMediaType(deleteTarget.id)
            onRefresh()
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}
