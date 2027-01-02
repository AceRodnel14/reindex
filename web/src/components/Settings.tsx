import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react'

import {
  createDrive,
  createMediaType,
  deleteDrive,
  deleteMediaType,
  EXPORT_CSV_URL,
  EXPORT_JSON_URL,
  importBackupJson,
  reorderMediaTypes,
  updateDrive,
  updateMediaType,
  type Bootstrap,
  type Drive,
  type ImportMode,
  type ImportResult,
  type MediaType,
} from '../api'
import { reorderMediaTypeIds, suggestPath } from '../archival'
import { clearRecentMediaTypes } from '../recent'
import { ConfirmDialog, ErrorNote, Modal, useAction } from './ui'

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

function DriveForm({
  editing,
  onCancel,
  onSaved,
}: {
  editing: Drive | null
  onCancel: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(editing?.name ?? '')
  const [rootPath, setRootPath] = useState(editing?.rootPath ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const { busy, error, run } = useAction()

  async function submit(e: FormEvent) {
    e.preventDefault()
    const ok = await run(async () => {
      if (editing) await updateDrive(editing.id, { name, rootPath, notes, isDefault: editing.isDefault })
      else await createDrive({ name, rootPath, notes })
      return true
    })
    if (ok) onSaved()
  }

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      {error && <ErrorNote error={error} />}
      <div className="grid2">
        <label className="field">
          <span className="field-label">Drive Label</span>
          <input className="input" placeholder="e.g. Archive-01 or HDD-4TB" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          <span className="field-label">Path Prefix Override (optional)</span>
          <input className="input mono" placeholder="e.g. D: or /archive/hdd1" value={rootPath} onChange={(e) => setRootPath(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span className="field-label">Notes (optional)</span>
        <input className="input" placeholder="Label, capacity, location..." value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="row end">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Drive'}
        </button>
      </div>
    </form>
  )
}

function DrivesSection({ drives, onRefresh }: { drives: Drive[]; onRefresh: () => void }) {
  const [driveModal, setDriveModal] = useState<{ mode: 'add' } | { mode: 'edit'; drive: Drive } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Drive | null>(null)
  const { busy, error, run } = useAction()

  async function toggleDefault(d: Drive) {
    const ok = await run(async () => {
      await updateDrive(d.id, { name: d.name, rootPath: d.rootPath, notes: d.notes, isDefault: !d.isDefault })
      return true
    })
    if (ok) onRefresh()
  }

  return (
    <div className="card stack-sm">
      <div className="row between">
        <h2>Storage Drives (optional)</h2>
        <button type="button" className="btn primary small" onClick={() => setDriveModal({ mode: 'add' })}>
          + Add Drive
        </button>
      </div>
      <p className="muted">Configure external drives or NAS volumes so suggested paths include your drive prefix and you can filter by drive.</p>
      {error && <ErrorNote error={error} />}

      {drives.length > 0 ? (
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
                    <button type="button" className="btn small" onClick={() => setDriveModal({ mode: 'edit', drive: d })}>Edit</button>
                    <button type="button" className="btn small danger" onClick={() => setDeleteTarget(d)}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <span className="hint">No storage drives configured yet.</span>
      )}

      {driveModal && (
        <Modal
          title={driveModal.mode === 'edit' ? `Edit Drive: ${driveModal.drive.name}` : 'Add Storage Drive'}
          wide
          onClose={() => setDriveModal(null)}
        >
          <DriveForm
            editing={driveModal.mode === 'edit' ? driveModal.drive : null}
            onCancel={() => setDriveModal(null)}
            onSaved={() => {
              setDriveModal(null)
              onRefresh()
            }}
          />
        </Modal>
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

function MediaTypeForm({
  editing,
  sampleDrive,
  onCancel,
  onSaved,
}: {
  editing: MediaType | null
  sampleDrive?: Drive
  onCancel: () => void
  onSaved: () => void
}) {
  const [label, setLabel] = useState(editing?.label ?? '')
  const [slug, setSlug] = useState(editing?.slug ?? '')
  const [pathTemplate, setPathTemplate] = useState(editing?.pathTemplate ?? '{drive}/{media_type}/{group_or_artist}/{year}/')
  const [folderPathTemplate, setFolderPathTemplate] = useState(editing?.folderPathTemplate ?? '')
  const { busy, error, run } = useAction()

  const sampleMediaType: MediaType = {
    id: 0,
    slug: slug.trim() || 'sample',
    label,
    pathTemplate,
    folderPathTemplate,
    sortOrder: 0,
    isDefault: false,
    createdAt: '',
  }
  const sampleArgs = {
    mediaType: sampleMediaType,
    drive: sampleDrive ?? { id: 0, name: 'Drive1', rootPath: '', notes: '', isDefault: false, createdAt: '' },
    groups: [{ id: 1, name: 'TWICE', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', memberships: [], createdAt: '' }],
    primaryGroupId: 1,
    artists: [{ id: 1, name: 'Nayeon' }],
    mediaDate: '2024-05-14',
    year: 2024,
    language: 'kor',
  }
  const filePreview = suggestPath({ ...sampleArgs, isFolder: false })
  const folderPreview = suggestPath({ ...sampleArgs, isFolder: true })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const ok = await run(async () => {
      if (editing) {
        await updateMediaType(editing.id, {
          slug,
          label,
          pathTemplate,
          folderPathTemplate,
          sortOrder: editing.sortOrder,
          isDefault: editing.isDefault,
        })
      } else {
        await createMediaType({
          slug,
          label,
          pathTemplate,
          folderPathTemplate,
          sortOrder: 0,
        })
      }
      return true
    })
    if (ok) onSaved()
  }

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <p className="muted small-meta">
        Tokens: <code>{'{drive}'}</code>, <code>{'{media_type}'}</code>, <code>{'{language}'}</code>, <code>{'{group}'}</code>, <code>{'{group_or_artist}'}</code>, <code>{'{artist}'}</code>, <code>{'{year}'}</code>, <code>{'{date}'}</code>, <code>{'{yymmdd}'}</code>.
      </p>
      {error && <ErrorNote error={error} />}
      <div className="grid2">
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
            autoFocus
          />
        </label>
        <label className="field">
          <span className="field-label">Folder Slug</span>
          <input className="input mono" placeholder="e.g. fancam" value={slug} onChange={(e) => setSlug(e.target.value)} required />
        </label>
      </div>
      <label className="field">
        <span className="field-label">File Path Template</span>
        <input className="input mono" value={pathTemplate} onChange={(e) => setPathTemplate(e.target.value)} required />
        <span className="hint">Preview (file): <code className="mono-path">{filePreview}</code></span>
      </label>
      <label className="field">
        <span className="field-label">Series / Folder Path Template (optional — used when &ldquo;Series / Folder&rdquo; is checked)</span>
        <input
          className="input mono"
          placeholder="Blank = same as file template (e.g. {drive}/{media_type}/{date}/)"
          value={folderPathTemplate}
          onChange={(e) => setFolderPathTemplate(e.target.value)}
        />
        <span className="hint">
          Preview (folder): <code className="mono-path">{folderPreview}</code>
          {!folderPathTemplate.trim() && ' (uses file template)'}
        </span>
      </label>
      <div className="row end">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy || !label.trim() || !slug.trim()}>
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Media Type'}
        </button>
      </div>
    </form>
  )
}

function MediaTypesSection({ mediaTypes, sampleDrive, onRefresh }: { mediaTypes: MediaType[]; sampleDrive?: Drive; onRefresh: () => void }) {
  const [typeModal, setTypeModal] = useState<{ mode: 'add' } | { mode: 'edit'; mediaType: MediaType } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<MediaType | null>(null)
  const [draggedId, setDraggedId] = useState<number | null>(null)
  const [dragOverId, setDragOverId] = useState<number | null>(null)
  const [pendingOrder, setPendingOrder] = useState<{ base: MediaType[]; items: MediaType[] } | null>(null)
  const { busy, error, run } = useAction()

  const displayTypes = pendingOrder && pendingOrder.base === mediaTypes ? pendingOrder.items : mediaTypes

  async function toggleDefault(mt: MediaType) {
    const ok = await run(async () => {
      await updateMediaType(mt.id, {
        slug: mt.slug,
        label: mt.label,
        pathTemplate: mt.pathTemplate,
        folderPathTemplate: mt.folderPathTemplate,
        sortOrder: mt.sortOrder,
        isDefault: !mt.isDefault,
      })
      return true
    })
    if (ok) {
      clearRecentMediaTypes()
      setPendingOrder(null)
      onRefresh()
    }
  }

  async function commitOrder(nextIds: number[]) {
    const byId = new Map(displayTypes.map((mt) => [mt.id, mt]))
    const optimistic = nextIds.map((id) => byId.get(id)).filter((mt): mt is MediaType => Boolean(mt))
    setPendingOrder({ base: mediaTypes, items: optimistic })
    const ok = await run(async () => {
      await reorderMediaTypes(nextIds)
      return true
    })
    if (ok) {
      clearRecentMediaTypes()
      onRefresh()
    } else {
      setPendingOrder(null)
    }
  }

  function handleDragStart(e: DragEvent<HTMLTableRowElement>, mt: MediaType) {
    if (busy || mt.isDefault) return
    setDraggedId(mt.id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(mt.id))
  }

  function handleDragOver(e: DragEvent<HTMLTableRowElement>, targetId: number) {
    if (draggedId === null || draggedId === targetId) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverId !== targetId) setDragOverId(targetId)
  }

  function handleDrop(e: DragEvent<HTMLTableRowElement>, targetId: number) {
    e.preventDefault()
    const sourceId = draggedId ?? Number(e.dataTransfer.getData('text/plain'))
    setDraggedId(null)
    setDragOverId(null)
    if (!sourceId) return
    const nextIds = reorderMediaTypeIds(displayTypes, sourceId, targetId)
    if (nextIds) {
      void commitOrder(nextIds)
    }
  }

  function moveBy(mt: MediaType, delta: -1 | 1) {
    const idx = displayTypes.findIndex((x) => x.id === mt.id)
    const target = displayTypes[idx + delta]
    if (!target) return
    const nextIds = reorderMediaTypeIds(displayTypes, mt.id, target.id)
    if (nextIds) {
      void commitOrder(nextIds)
    }
  }

  return (
    <div className="card stack-sm">
      <div className="row between">
        <h2>Media Types &amp; Path Templates</h2>
        <button type="button" className="btn primary small" onClick={() => setTypeModal({ mode: 'add' })}>
          + Add Media Type
        </button>
      </div>
      <p className="muted">
        Drag rows (or use ↑/↓) to set the base dropdown order (updating order resets cached recent media types). The Default type always stays first and is pre-selected when adding media.
      </p>
      {error && <ErrorNote error={error} />}

      <table className="table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Default</th>
            <th>Label / Slug</th>
            <th>Path Templates</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {displayTypes.map((mt, idx) => {
            const minDraggableIdx = displayTypes[0]?.isDefault ? 1 : 0
            const canMoveUp = !mt.isDefault && idx > minDraggableIdx
            const canMoveDown = !mt.isDefault && idx < displayTypes.length - 1
            const rowClasses = [
              'drag-row',
              draggedId === mt.id ? 'dragging' : '',
              dragOverId === mt.id ? 'drag-over' : '',
            ].filter(Boolean).join(' ')
            return (
              <tr
                key={mt.id}
                className={rowClasses}
                draggable={!busy && !mt.isDefault}
                onDragStart={(e) => handleDragStart(e, mt)}
                onDragOver={(e) => handleDragOver(e, mt.id)}
                onDragLeave={() => { if (dragOverId === mt.id) setDragOverId(null) }}
                onDrop={(e) => handleDrop(e, mt.id)}
                onDragEnd={() => { setDraggedId(null); setDragOverId(null) }}
              >
                <td data-label="Order">
                  <div className="drag-cell">
                    {mt.isDefault ? (
                      <span className="badge muted-pill" title="Default media type always stays first">First</span>
                    ) : (
                      <>
                        <span className="drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
                        <button
                          type="button"
                          className="order-btn"
                          disabled={busy || !canMoveUp}
                          aria-label={`Move ${mt.label} up`}
                          onClick={() => moveBy(mt, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="order-btn"
                          disabled={busy || !canMoveDown}
                          aria-label={`Move ${mt.label} down`}
                          onClick={() => moveBy(mt, 1)}
                        >
                          ↓
                        </button>
                      </>
                    )}
                  </div>
                </td>
                <td data-label="Default">
                  <input
                    type="checkbox"
                    checked={mt.isDefault}
                    disabled={busy}
                    aria-label={`Set ${mt.label} as default media type`}
                    onChange={() => void toggleDefault(mt)}
                  />
                </td>
                <td data-label="Label">
                  <div><strong>{mt.label}</strong></div>
                  <div className="chips sub-line">
                    <span className="badge muted-pill mono-path">{mt.slug}</span>
                    {mt.isDefault && <span className="badge">Default</span>}
                  </div>
                </td>
                <td data-label="Path Templates">
                  <div className="mono-path">{mt.pathTemplate}</div>
                  {mt.folderPathTemplate && (
                    <div className="sub-line">
                      Folder: <span className="mono-path">{mt.folderPathTemplate}</span>
                    </div>
                  )}
                </td>
                <td>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setTypeModal({ mode: 'edit', mediaType: mt })}
                    >
                      Edit
                    </button>
                    <button type="button" className="btn small danger" onClick={() => setDeleteTarget(mt)}>Delete</button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      {typeModal && (
        <Modal
          title={typeModal.mode === 'edit' ? `Edit Media Type: ${typeModal.mediaType.label}` : 'Add Media Type'}
          wide
          onClose={() => setTypeModal(null)}
        >
          <MediaTypeForm
            editing={typeModal.mode === 'edit' ? typeModal.mediaType : null}
            sampleDrive={sampleDrive}
            onCancel={() => setTypeModal(null)}
            onSaved={() => {
              setTypeModal(null)
              onRefresh()
            }}
          />
        </Modal>
      )}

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
