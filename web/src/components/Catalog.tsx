import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  createMedia,
  deleteMedia,
  EXPORT_CSV_URL,
  EXPORT_JSON_URL,
  listMedia,
  UnauthorizedError,
  updateMedia,
  type Artist,
  type Bootstrap,
  type Media,
  type MediaFilter,
  type MediaInput,
  type SortBy,
} from '../api'
import { artistOptionLabel, buildGroupsByArtist, findDuplicateArtistNames } from '../artist'
import {
  loadCatalogSort,
  loadRecentCache,
  nextCatalogSort,
  orderByRecentIds,
  orderByRecentStrings,
  orderMediaTypesWithRecent,
  recordRecentArtists,
  recordRecentGroups,
  recordRecentLanguage,
  recordRecentMediaType,
  saveCatalogSort,
} from '../recent'
import { MediaForm } from './MediaForm'
import { ConfirmDialog, CopyButton, ErrorNote, Modal, Spinner, errMsg } from './ui'

type Props = {
  bootstrap: Bootstrap
  initialArtistId?: string
  onRefreshBootstrap: () => void
  onArtistCreated: (artist: Artist) => void
  onUnauthorized: () => void
}

export function Catalog({ bootstrap, initialArtistId = '', onRefreshBootstrap, onArtistCreated, onUnauthorized }: Props) {
  const [items, setItems] = useState<Media[]>()
  const [loadError, setLoadError] = useState<string>()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [driveId, setDriveId] = useState('')
  const [mediaTypeId, setMediaTypeId] = useState('')
  const [groupId, setGroupId] = useState('')
  const [artistId, setArtistId] = useState(initialArtistId)
  const [tag, setTag] = useState('')
  const [language, setLanguage] = useState('')
  const [year, setYear] = useState('')
  const [duplicatesOnly, setDuplicatesOnly] = useState(false)
  const [pathDiffers, setPathDiffers] = useState(false)
  const [catalogSort, setCatalogSort] = useState(() => loadCatalogSort())
  const { sortBy, order } = catalogSort
  const [token, setToken] = useState(0)

  const [modalMode, setModalMode] = useState<'closed' | 'add' | 'edit'>('closed')
  const [editing, setEditing] = useState<Media | null>(null)
  const [formBusy, setFormBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Media | null>(null)
  const [recent, setRecent] = useState(() => loadRecentCache())

  const reload = useCallback(() => setToken((t) => t + 1), [])

  const orderedMediaTypes = useMemo(
    () => orderMediaTypesWithRecent(bootstrap.mediaTypes, recent.mediaTypes),
    [bootstrap.mediaTypes, recent.mediaTypes],
  )
  const orderedGroups = useMemo(
    () => orderByRecentIds(bootstrap.groups, recent.groups),
    [bootstrap.groups, recent.groups],
  )
  const orderedArtists = useMemo(
    () => orderByRecentIds(bootstrap.artists, recent.artists),
    [bootstrap.artists, recent.artists],
  )
  const orderedLanguages = useMemo(
    () => orderByRecentStrings(bootstrap.languages, recent.languages),
    [bootstrap.languages, recent.languages],
  )

  const groupsByArtist = useMemo(
    () => buildGroupsByArtist(bootstrap.groups, false),
    [bootstrap.groups],
  )
  const duplicateArtistNames = useMemo(
    () => findDuplicateArtistNames(bootstrap.artists),
    [bootstrap.artists],
  )

  useEffect(() => {
    const t = window.setTimeout(() => setQ(search), 220)
    return () => window.clearTimeout(t)
  }, [search])

  useEffect(() => {
    let live = true
    const filter: MediaFilter = {
      q,
      driveId: driveId || undefined,
      mediaTypeId: mediaTypeId || undefined,
      groupId: groupId || undefined,
      artistId: artistId || undefined,
      tag: tag || undefined,
      language: language || undefined,
      year: year.trim().length === 4 ? year.trim() : undefined,
      duplicatesOnly,
      pathDiffers,
      sortBy,
      order,
    }
    listMedia(filter).then(
      (data) => { if (live) { setItems(data); setLoadError(undefined) } },
      (e: unknown) => {
        if (!live) return
        if (e instanceof UnauthorizedError) onUnauthorized()
        else setLoadError(errMsg(e))
      },
    )
    return () => { live = false }
  }, [q, driveId, mediaTypeId, groupId, artistId, tag, language, year, duplicatesOnly, pathDiffers, sortBy, order, token, onUnauthorized])

  function toggleSort(col: Exclude<SortBy, ''>) {
    setCatalogSort((cur) => {
      const next = nextCatalogSort(cur, col)
      saveCatalogSort(next)
      return next
    })
  }

  const sortMark = (col: SortBy) => (sortBy !== col ? '⬍' : order === 'asc' ? '▲' : '▼')

  function clearFilters() {
    setSearch('')
    setQ('')
    setDriveId('')
    setMediaTypeId('')
    setGroupId('')
    setArtistId('')
    setTag('')
    setLanguage('')
    setYear('')
    setDuplicatesOnly(false)
    setPathDiffers(false)
  }

  const hasFilters = Boolean(
    q || driveId || mediaTypeId || groupId || artistId || tag || language || year || duplicatesOnly || pathDiffers,
  )

  async function handleSave(input: MediaInput): Promise<boolean> {
    setFormBusy(true)
    setFormError(null)
    try {
      if (modalMode === 'edit' && editing) {
        await updateMedia(editing.id, input)
      } else {
        await createMedia(input)
      }
      recordRecentMediaType(input.mediaTypeId)
      if (input.groupIds.length > 0) {
        recordRecentGroups(input.groupIds)
      } else if (input.artistIds.length > 0) {
        recordRecentArtists(input.artistIds)
      }
      if (input.language) {
        recordRecentLanguage(input.language)
      }
      setRecent(loadRecentCache())
      setModalMode('closed')
      setEditing(null)
      reload()
      onRefreshBootstrap()
      return true
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized()
      else setFormError(errMsg(e))
      return false
    } finally {
      setFormBusy(false)
    }
  }

  return (
    <section className="stack">
      <div className="row between">
        <div className="row">
          <button
            type="button"
            className="btn primary"
            onClick={() => { setEditing(null); setFormError(null); setModalMode('add') }}
          >
            + Add Media
          </button>
          <a className="btn" href={EXPORT_CSV_URL} download>Export CSV</a>
          <a className="btn" href={EXPORT_JSON_URL} download>Export JSON</a>
        </div>
        <div className="row">
          <button
            type="button"
            className={duplicatesOnly ? 'btn small toggle-on' : 'btn small'}
            onClick={() => setDuplicatesOnly((v) => !v)}
          >
            Duplicates only
          </button>
          <button
            type="button"
            className={pathDiffers ? 'btn small toggle-on' : 'btn small'}
            onClick={() => setPathDiffers((v) => !v)}
          >
            Path differs
          </button>
          {hasFilters && (
            <button type="button" className="btn small ghost" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      <div className="card stack-sm">
        <div className="filter-grid">
          <input
            className="input"
            type="search"
            placeholder="Search title, path, group, artist, tag..."
            aria-label="Search catalog"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="input" aria-label="Filter by drive" value={driveId} onChange={(e) => setDriveId(e.target.value)}>
            <option value="">All drives</option>
            <option value="none">No drive</option>
            {bootstrap.drives.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select
            className="input"
            aria-label="Filter by media type"
            value={mediaTypeId}
            onChange={(e) => {
              const val = e.target.value
              setMediaTypeId(val)
              if (val) setRecent(recordRecentMediaType(Number(val)))
            }}
          >
            <option value="">All types</option>
            {orderedMediaTypes.map((mt) => <option key={mt.id} value={mt.id}>{mt.label}</option>)}
          </select>
          <select
            className="input"
            aria-label="Filter by group"
            value={groupId}
            onChange={(e) => {
              const val = e.target.value
              setGroupId(val)
              if (val) setRecent(recordRecentGroups([Number(val)]))
            }}
          >
            <option value="">All groups</option>
            {orderedGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select
            className="input"
            aria-label="Filter by artist"
            value={artistId}
            onChange={(e) => {
              const val = e.target.value
              setArtistId(val)
              if (val) setRecent(recordRecentArtists([Number(val)]))
            }}
          >
            <option value="">All artists</option>
            {orderedArtists.map((a) => (
              <option key={a.id} value={a.id}>
                {artistOptionLabel(a, groupsByArtist, duplicateArtistNames)}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Filter by language"
            value={language}
            onChange={(e) => {
              const val = e.target.value
              setLanguage(val)
              if (val) setRecent(recordRecentLanguage(val))
            }}
          >
            <option value="">All languages</option>
            {orderedLanguages.map((lang) => <option key={lang} value={lang}>{lang}</option>)}
          </select>
          <input
            className="input mono"
            inputMode="numeric"
            placeholder="Year"
            aria-label="Filter by year"
            value={year}
            onChange={(e) => setYear(e.target.value)}
          />
        </div>
        {bootstrap.tags.length > 0 && (
          <div className="chips">
            <span className="muted small-meta">Tags:</span>
            {bootstrap.tags.map((t) => (
              <button
                key={t}
                type="button"
                className={tag === t ? 'badge clickable' : 'badge muted-pill clickable'}
                onClick={() => setTag((cur) => (cur === t ? '' : t))}
              >
                #{t}
              </button>
            ))}
          </div>
        )}
      </div>

      {loadError && <ErrorNote error={loadError} onRetry={reload} />}
      {!items && !loadError && <Spinner />}

      {items && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="sort" onClick={() => toggleSort('title')}>
                    Title {sortMark('title')}
                  </button>
                </th>
                <th>
                  <button type="button" className="sort" onClick={() => toggleSort('date')}>
                    Type / Date {sortMark('date')}
                  </button>
                </th>
                <th>Groups &amp; Artists</th>
                <th>
                  <button type="button" className="sort" onClick={() => toggleSort('path')}>
                    Location {sortMark('path')}
                  </button>
                </th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((m) => (
                <tr key={m.id}>
                  <td data-label="Title">
                    <div className="title-cell">{m.title}</div>
                    <div className="chips sub-line">
                      {m.isFolder && <span className="badge muted-pill">Folder / Series</span>}
                      {m.duplicateCount > 1 && (
                        <button
                          type="button"
                          className="badge warn clickable"
                          title="Filter to duplicate titles"
                          onClick={() => setDuplicatesOnly(true)}
                        >
                          {m.duplicateCount}× repeat
                        </button>
                      )}
                      {m.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="badge muted-pill clickable"
                          onClick={() => setTag((cur) => (cur === t ? '' : t))}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                    {m.notes && <div className="sub-line">{m.notes}</div>}
                  </td>

                  <td data-label="Type / Date">
                    <div className="chips">
                      <button
                        type="button"
                        className="badge clickable"
                        onClick={() => setMediaTypeId(String(m.mediaTypeId))}
                      >
                        {m.mediaTypeLabel}
                      </button>
                      <button
                        type="button"
                        className={language === m.language ? 'badge mono-path clickable' : 'badge muted-pill mono-path clickable'}
                        title="Filter by language"
                        onClick={() => setLanguage((cur) => (cur === m.language ? '' : m.language))}
                      >
                        {m.language}
                      </button>
                    </div>
                    <div className="sub-line mono-path">
                      {m.mediaDate
                        ? m.mediaDate
                        : m.year
                          ? (m.endYear ? `${m.year}–${m.endYear}` : String(m.year))
                          : 'No date'}
                    </div>
                  </td>

                  <td data-label="Groups & Artists">
                    <div className="chips">
                      {m.groups.map((g) => (
                        <button
                          key={`g-${g.id}`}
                          type="button"
                          className="badge clickable"
                          onClick={() => setGroupId(String(g.id))}
                        >
                          {g.name}
                        </button>
                      ))}
                      {m.artists.map((a) => (
                        <button
                          key={`a-${a.id}`}
                          type="button"
                          className="badge muted-pill clickable"
                          onClick={() => setArtistId(String(a.id))}
                        >
                          {a.name}
                        </button>
                      ))}
                      {m.groups.length === 0 && m.artists.length === 0 && <span className="muted">—</span>}
                    </div>
                  </td>

                  <td data-label="Location">
                    <div className="row">
                      {m.driveName && (
                        <button
                          type="button"
                          className="badge ok clickable"
                          onClick={() => m.driveId && setDriveId(String(m.driveId))}
                        >
                          {m.driveName}
                        </button>
                      )}
                      {m.pathDiffers && <span className="badge warn">Custom path</span>}
                    </div>
                    <div className="mono-path sub-line">{m.path || <span className="muted">(no path set)</span>}</div>
                  </td>

                  <td>
                    <div className="actions">
                      {m.path && <CopyButton text={m.path} label="Copy path" />}
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => { setEditing(m); setFormError(null); setModalMode('edit') }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => setConfirmDelete(m)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 && (
            <div className="empty">
              <p>{hasFilters ? 'No archived media match the current filters.' : 'Your archive index is empty.'}</p>
              {!hasFilters && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => { setEditing(null); setFormError(null); setModalMode('add') }}
                >
                  + Add your first media entry
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {items && (
        <div className="muted small-meta">
          Showing {items.length} {items.length === 1 ? 'entry' : 'entries'}
        </div>
      )}

      {modalMode !== 'closed' && (
        <Modal
          title={modalMode === 'edit' ? 'Edit Media Entry' : 'Add Media Entry'}
          wide
          onClose={() => { setModalMode('closed'); setEditing(null) }}
        >
          <MediaForm
            bootstrap={bootstrap}
            initial={editing ?? undefined}
            submitLabel={modalMode === 'edit' ? 'Save changes' : 'Add to archive'}
            busy={formBusy}
            error={formError}
            onSubmit={handleSave}
            onCancel={() => { setModalMode('closed'); setEditing(null) }}
            onArtistCreated={onArtistCreated}
            onUnauthorized={onUnauthorized}
          />
        </Modal>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete media entry"
          message={<>Remove <strong>{confirmDelete.title}</strong> from the index? (This only edits the catalog; your files are untouched.)</>}
          confirmLabel="Delete"
          onConfirm={async () => {
            await deleteMedia(confirmDelete.id)
            reload()
            onRefreshBootstrap()
          }}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </section>
  )
}
