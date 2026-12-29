import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'

import {
  createArtist,
  findDuplicates,
  UnauthorizedError,
  type Artist,
  type Bootstrap,
  type Media,
  type MediaDuplicate,
  type MediaInput,
} from '../api'
import {
  activeMembersForGroups,
  cleanPath,
  DEFAULT_LANGUAGE,
  defaultDriveId,
  detectDateFromTitle,
  normalizeLanguage,
  parseFlexibleDate,
  suggestPath,
  syncMediaTypeTag,
} from '../archival'
import { artistOptionLabel, buildGroupsByArtist, findDuplicateArtistNames } from '../artist'
import { ArtistPicker } from './ArtistParts'
import { ErrorNote, errMsg } from './ui'

type Props = {
  bootstrap: Bootstrap
  initial?: Media
  submitLabel: string
  busy: boolean
  error: string | null
  onSubmit: (input: MediaInput) => Promise<boolean>
  onCancel: () => void
  onArtistCreated: (artist: Artist) => void
  onUnauthorized: () => void
}

export function MediaForm({
  bootstrap,
  initial,
  submitLabel,
  busy,
  error,
  onSubmit,
  onCancel,
  onArtistCreated,
  onUnauthorized,
}: Props) {
  const defaultTypeId = initial?.mediaTypeId ?? bootstrap.mediaTypes[0]?.id ?? 0
  const initialTypeSlug = bootstrap.mediaTypes.find((t) => t.id === defaultTypeId)?.slug.toLowerCase() ?? ''

  const [title, setTitle] = useState(initial?.title ?? '')
  const [isFolder, setIsFolder] = useState(initial?.isFolder ?? false)
  const [mediaTypeId, setMediaTypeId] = useState<number>(defaultTypeId)
  const [driveId, setDriveId] = useState<number | null>(
    initial ? initial.driveId : defaultDriveId(bootstrap.drives),
  )
  const [mediaDate, setMediaDate] = useState(initial?.mediaDate ?? '')
  const [yearStr, setYearStr] = useState(initial?.year ? String(initial.year) : '')
  const [endYearStr, setEndYearStr] = useState(initial?.endYear ? String(initial.endYear) : '')
  const [language, setLanguage] = useState(initial?.language ?? '')
  const [dateTouched, setDateTouched] = useState(Boolean(initial))
  const [dateHint, setDateHint] = useState<string | null>(null)

  const [groupIds, setGroupIds] = useState<number[]>(initial?.groups.map((g) => g.id) ?? [])
  const [primaryGroupId, setPrimaryGroupId] = useState<number | null>(initial?.primaryGroupId ?? null)
  const [artistIds, setArtistIds] = useState<number[]>(initial?.artists.map((a) => a.id) ?? [])
  const [memberHint, setMemberHint] = useState<string | null>(null)

  const [tags, setTags] = useState<string[]>(() => {
    if (initial) return initial.tags
    return initialTypeSlug ? [initialTypeSlug] : []
  })
  const [tagQuery, setTagQuery] = useState('')
  const [notes, setNotes] = useState(initial?.notes ?? '')

  const [pathValue, setPathValue] = useState(initial?.path ?? '')
  const [pathCustom, setPathCustom] = useState(Boolean(initial))

  const [groupQuery, setGroupQuery] = useState('')
  const [groupOpen, setGroupOpen] = useState(false)
  const [artistQuery, setArtistQuery] = useState('')
  const [creatingArtist, setCreatingArtist] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const [duplicates, setDuplicates] = useState<MediaDuplicate[]>([])

  const selectedType = useMemo(
    () => bootstrap.mediaTypes.find((t) => t.id === mediaTypeId),
    [bootstrap.mediaTypes, mediaTypeId],
  )
  const selectedDrive = useMemo(
    () => (driveId !== null ? bootstrap.drives.find((d) => d.id === driveId) : undefined),
    [bootstrap.drives, driveId],
  )
  const selectedGroups = useMemo(
    () => groupIds.map((id) => bootstrap.groups.find((g) => g.id === id)).filter((g): g is NonNullable<typeof g> => Boolean(g)),
    [bootstrap.groups, groupIds],
  )
  const selectedArtists = useMemo(
    () => artistIds.map((id) => bootstrap.artists.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => Boolean(a)),
    [bootstrap.artists, artistIds],
  )
  const groupsByArtist = useMemo(
    () => buildGroupsByArtist(bootstrap.groups, false),
    [bootstrap.groups],
  )
  const duplicateArtistNames = useMemo(
    () => findDuplicateArtistNames(bootstrap.artists),
    [bootstrap.artists],
  )

  const parsedYear = useMemo(() => {
    const n = Number(yearStr.trim())
    return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null
  }, [yearStr])

  const normalizedMediaDate = useMemo(() => {
    const p = parseFlexibleDate(mediaDate)
    return p && p.length === 10 ? p : ''
  }, [mediaDate])

  const computedSuggestedPath = useMemo(() => suggestPath({
    mediaType: selectedType,
    drive: selectedDrive,
    groups: selectedGroups,
    primaryGroupId,
    artists: selectedArtists.map((a) => ({ id: a.id, name: a.name })),
    year: parsedYear,
    language,
  }), [selectedType, selectedDrive, selectedGroups, primaryGroupId, selectedArtists, parsedYear, language])

  const detectedFromTitle = useMemo(() => detectDateFromTitle(title), [title])

  // Auto-follow suggested path on new entries until manually edited.
  const displayedPath = pathCustom ? pathValue : computedSuggestedPath

  // Live duplicate check as title changes (debounced).
  useEffect(() => {
    const trimmed = title.trim()
    if (trimmed.length < 2) return
    let live = true
    const t = window.setTimeout(() => {
      findDuplicates(trimmed, initial?.id).then(
        (res) => { if (live) setDuplicates(res) },
        (e: unknown) => {
          if (!live) return
          if (e instanceof UnauthorizedError) onUnauthorized()
        },
      )
    }, 250)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [title, initial?.id, onUnauthorized])

  const visibleDuplicates = title.trim().length >= 2 ? duplicates : []

  function handleTitleChange(next: string) {
    setTitle(next)
    if (!dateTouched) {
      const det = detectDateFromTitle(next)
      if (det) {
        setMediaDate(det.date)
        setYearStr(String(det.year))
        setDateHint(`Auto-detected ${det.date} from title`)
      } else {
        setMediaDate('')
        setYearStr('')
        setDateHint(null)
      }
    }
  }

  function handleMediaTypeChange(nextTypeId: number) {
    const prevSlug = bootstrap.mediaTypes.find((t) => t.id === mediaTypeId)?.slug ?? null
    const nextSlug = bootstrap.mediaTypes.find((t) => t.id === nextTypeId)?.slug ?? ''
    setMediaTypeId(nextTypeId)
    if (nextSlug) {
      setTags((prev) => syncMediaTypeTag(prev, prevSlug, nextSlug))
    }
  }

  function applyDetectedDate() {
    if (!detectedFromTitle) return
    setMediaDate(detectedFromTitle.date)
    setYearStr(String(detectedFromTitle.year))
    setDateTouched(true)
    setDateHint(`Applied ${detectedFromTitle.date} from title`)
  }

  function handleDateBlur() {
    const raw = mediaDate.trim()
    if (!raw) return
    const parsed = parseFlexibleDate(raw)
    if (!parsed) return
    if (parsed.length === 4) {
      setMediaDate('')
      setYearStr(parsed)
    } else {
      setMediaDate(parsed)
      setYearStr(parsed.slice(0, 4))
    }
  }

  function addGroup(gid: number) {
    if (groupIds.includes(gid)) return
    const nextGroupIds = [...groupIds, gid]
    setGroupIds(nextGroupIds)
    if (nextGroupIds.length === 1) {
      setPrimaryGroupId(gid)
    }
    const members = activeMembersForGroups(bootstrap.groups, [gid], normalizedMediaDate, parsedYear)
    if (members.length > 0) {
      let added = 0
      setArtistIds((prev) => {
        const merged = [...prev]
        for (const aid of members) {
          if (!merged.includes(aid)) {
            merged.push(aid)
            added++
          }
        }
        return merged
      })
      const g = bootstrap.groups.find((x) => x.id === gid)
      const scope = normalizedMediaDate || (parsedYear ? String(parsedYear) : 'active lineup')
      setMemberHint(`Auto-added ${added} member${added === 1 ? '' : 's'} from ${g?.name ?? 'group'} (${scope}). Remove anyone absent below.`)
    }
    setGroupQuery('')
    setGroupOpen(false)
  }

  function removeGroup(gid: number) {
    const next = groupIds.filter((x) => x !== gid)
    setGroupIds(next)
    if (primaryGroupId === gid) {
      setPrimaryGroupId(next.length === 1 ? next[0] : null)
    }
  }

  function syncMembersForDate() {
    if (groupIds.length === 0) return
    const members = activeMembersForGroups(bootstrap.groups, groupIds, normalizedMediaDate, parsedYear)
    setArtistIds(members)
    const scope = normalizedMediaDate || (parsedYear ? String(parsedYear) : 'active lineup')
    setMemberHint(`Synced ${members.length} member${members.length === 1 ? '' : 's'} for ${scope}.`)
  }

  function addArtistId(aid: number) {
    if (!artistIds.includes(aid)) {
      setArtistIds((prev) => [...prev, aid])
    }
    setArtistQuery('')
  }

  function removeArtistId(aid: number) {
    setArtistIds((prev) => prev.filter((x) => x !== aid))
  }

  async function handleInlineCreateArtist(name: string) {
    const clean = name.trim()
    if (!clean || creatingArtist) return
    setCreatingArtist(true)
    setLocalError(null)
    try {
      const created = await createArtist({ name: clean, aliases: '', photoUrl: '', notes: '' })
      onArtistCreated(created)
      setArtistIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]))
      setArtistQuery('')
    } catch (e) {
      if (e instanceof UnauthorizedError) onUnauthorized()
      else setLocalError(errMsg(e))
    } finally {
      setCreatingArtist(false)
    }
  }

  function addTag(raw: string) {
    const clean = raw.trim().toLowerCase()
    if (clean && !tags.includes(clean)) {
      setTags((prev) => [...prev, clean])
    }
    setTagQuery('')
  }

  function onTagKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      if (tagQuery.trim()) addTag(tagQuery)
    }
  }

  const filteredGroups = useMemo(() => {
    const q = groupQuery.trim().toLowerCase()
    return bootstrap.groups
      .filter((g) => !groupIds.includes(g.id))
      .filter((g) => !q || g.name.toLowerCase().includes(q) || g.aliases.toLowerCase().includes(q))
      .slice(0, 12)
  }, [bootstrap.groups, groupIds, groupQuery])

  const suggestedTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase()
    return bootstrap.tags
      .filter((t) => !tags.includes(t))
      .filter((t) => !q || t.includes(q))
      .slice(0, 8)
  }, [bootstrap.tags, tags, tagQuery])

  const languageOptions = useMemo(() => {
    const common = [DEFAULT_LANGUAGE, 'eng', 'kor', 'jpn', 'zho', 'spa', 'tgl']
    const set = new Set<string>([...common, ...bootstrap.languages])
    return [...set]
  }, [bootstrap.languages])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setLocalError(null)

    let finalDate = ''
    let finalYear = parsedYear
    if (mediaDate.trim()) {
      const parsed = parseFlexibleDate(mediaDate)
      if (!parsed) {
        setLocalError('Date must be YYMMDD, YYYY-MM-DD, or YYYY.')
        return
      }
      if (parsed.length === 4) {
        if (finalYear === null) finalYear = Number(parsed)
      } else {
        finalDate = parsed
        if (finalYear === null) finalYear = Number(parsed.slice(0, 4))
      }
    }

    let finalEndYear: number | null = null
    if (endYearStr.trim()) {
      const n = Number(endYearStr.trim())
      if (!Number.isInteger(n) || n < 1900 || n > 2100) {
        setLocalError('End year must be a 4-digit year (1900–2100).')
        return
      }
      finalEndYear = n
    }

    const finalLanguage = normalizeLanguage(language)
    if (!finalLanguage) {
      setLocalError('Language must be a 3-letter code (e.g. eng, kor, int).')
      return
    }

    const pendingTag = tagQuery.trim().toLowerCase()
    const finalTags = pendingTag && !tags.includes(pendingTag) ? [...tags, pendingTag] : tags

    await onSubmit({
      title: title.trim(),
      isFolder,
      mediaTypeId,
      driveId,
      primaryGroupId: groupIds.length > 0 ? primaryGroupId : null,
      mediaDate: finalDate,
      year: finalYear,
      endYear: finalEndYear,
      language: finalLanguage,
      path: cleanPath(displayedPath),
      groupIds,
      artistIds,
      tags: finalTags,
      notes: notes.trim(),
    })
  }

  const pathDiffersLive = Boolean(
    computedSuggestedPath &&
    cleanPath(displayedPath).toLowerCase() !== computedSuggestedPath.toLowerCase(),
  )

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      {(error || localError) && <ErrorNote error={error ?? localError!} />}

      <div className="stack-sm">
        <div className="row between">
          <label className="field-label" htmlFor="media-title">Title (file name or series folder)</label>
          <label className="check-inline">
            <input type="checkbox" checked={isFolder} onChange={(e) => setIsFolder(e.target.checked)} />
            Series / Folder
          </label>
        </div>
        <input
          id="media-title"
          className="input"
          placeholder="e.g. 230514 TWICE - Ready To Be.mp4 or Hospital Playlist"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          required
          autoFocus
        />
        {detectedFromTitle && (dateHint || detectedFromTitle.date !== normalizedMediaDate) && (
          <div className="row">
            <span className="hint">
              {dateHint ?? `Detected YYMMDD date ${detectedFromTitle.date} in title.`}
            </span>
            {detectedFromTitle.date !== normalizedMediaDate && (
              <button type="button" className="btn small" onClick={applyDetectedDate}>
                Use {detectedFromTitle.date}
              </button>
            )}
          </div>
        )}
      </div>

      {visibleDuplicates.length > 0 && (
        <div className="note warn" role="status">
          <div>
            <strong>Possible repeat found ({visibleDuplicates.length}):</strong>
            <ul className="dup-list">
              {visibleDuplicates.map((d) => (
                <li key={d.id}>
                  <strong>{d.title}</strong>
                  {' — '}
                  {d.driveName ? `${d.driveName} · ` : ''}
                  {d.mediaTypeLabel}
                  {d.mediaDate || d.year ? ` (${d.mediaDate || d.year})` : ''}
                  {d.path ? <> · <span className="mono-path">{d.path}</span></> : ''}
                </li>
              ))}
            </ul>
            <span className="hint">You can still save if this is an intentional backup on another drive/folder.</span>
          </div>
        </div>
      )}

      <div className="grid3">
        <label className="field">
          <span className="field-label">Media Type</span>
          <select
            className="input"
            value={mediaTypeId}
            onChange={(e) => handleMediaTypeChange(Number(e.target.value))}
            required
          >
            {bootstrap.mediaTypes.map((mt) => (
              <option key={mt.id} value={mt.id}>
                {mt.label} ({mt.slug})
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field-label">Drive (optional)</span>
          <select
            className="input"
            value={driveId ?? ''}
            onChange={(e) => setDriveId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">No drive / Unassigned</option>
            {bootstrap.drives.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}{d.rootPath ? ` (${d.rootPath})` : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field-label">Language (3-letter, optional)</span>
          <input
            className="input mono"
            list="media-language-options"
            maxLength={3}
            placeholder="int (e.g. eng, kor)"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            onBlur={() => {
              const cleaned = language.trim().toLowerCase()
              if (cleaned !== language) setLanguage(cleaned)
            }}
          />
          <datalist id="media-language-options">
            {languageOptions.map((code) => (
              <option key={code} value={code} />
            ))}
          </datalist>
        </label>
      </div>

      <div className="grid3">
        <label className="field">
          <span className="field-label">Date (YYMMDD or YYYY-MM-DD)</span>
          <input
            className="input mono"
            placeholder="230514 or 2023-05-14"
            value={mediaDate}
            onChange={(e) => { setMediaDate(e.target.value); setDateTouched(true); setDateHint(null) }}
            onBlur={handleDateBlur}
          />
        </label>

        <label className="field">
          <span className="field-label">{isFolder ? 'Start Year (for path)' : 'Year (for path)'}</span>
          <input
            className="input mono"
            inputMode="numeric"
            placeholder="YYYY"
            value={yearStr}
            onChange={(e) => { setYearStr(e.target.value); setDateTouched(true) }}
          />
        </label>

        <label className="field">
          <span className="field-label">End Year (optional)</span>
          <input
            className="input mono"
            inputMode="numeric"
            placeholder="ongoing / YYYY"
            value={endYearStr}
            onChange={(e) => setEndYearStr(e.target.value)}
          />
        </label>
      </div>

      {/* Groups picker */}
      <div className="stack-sm">
        <div className="row between">
          <span className="field-label">Groups (optional, multiple allowed)</span>
          {groupIds.length > 0 && (
            <button type="button" className="btn small" onClick={syncMembersForDate}>
              Sync members for {normalizedMediaDate || parsedYear || 'active lineup'}
            </button>
          )}
        </div>
        {selectedGroups.length > 0 && (
          <div className="chips">
            {selectedGroups.map((g) => {
              const isPrimary = primaryGroupId === g.id || (selectedGroups.length === 1 && primaryGroupId === null)
              return (
                <span key={g.id} className={isPrimary ? 'chip primary-chip' : 'chip'}>
                  {selectedGroups.length > 1 && (
                    <button
                      type="button"
                      className="chip-btn"
                      title={primaryGroupId === g.id ? 'Primary group for path (click to use "various")' : 'Set as primary group for path'}
                      onClick={() => setPrimaryGroupId(primaryGroupId === g.id ? null : g.id)}
                    >
                      {primaryGroupId === g.id ? '★' : '☆'}
                    </button>
                  )}
                  {g.name}
                  <button type="button" className="chip-btn" aria-label={`Remove ${g.name}`} onClick={() => removeGroup(g.id)}>×</button>
                </span>
              )
            })}
            {selectedGroups.length > 1 && primaryGroupId === null && (
              <span className="hint">Path uses <code>various</code> (click ★ to pick a primary group).</span>
            )}
          </div>
        )}
        <div className="combo">
          <input
            className="input"
            placeholder={bootstrap.groups.length ? 'Add a group...' : 'No groups yet — create groups in Groups & Artists'}
            value={groupQuery}
            onFocus={() => setGroupOpen(true)}
            onBlur={() => window.setTimeout(() => setGroupOpen(false), 150)}
            onChange={(e) => { setGroupQuery(e.target.value); setGroupOpen(true) }}
            disabled={bootstrap.groups.length === 0}
          />
          {groupOpen && filteredGroups.length > 0 && (
            <div className="combo-list" role="listbox">
              {filteredGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="combo-item"
                  onMouseDown={(e) => { e.preventDefault(); addGroup(g.id) }}
                >
                  <span>{g.name}</span>
                  <span className="muted">{g.memberships.length} members</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Present Artists picker with inline creation */}
      <div className="stack-sm">
        <span className="field-label">Present Artists (auto-filled from groups; remove absent or add solo/guests)</span>
        {memberHint && <span className="hint">{memberHint}</span>}
        {selectedArtists.length > 0 && (
          <div className="chips">
            {selectedArtists.map((a) => {
              const label = artistOptionLabel(a, groupsByArtist, duplicateArtistNames)
              return (
                <span key={a.id} className="chip">
                  {label}
                  <button type="button" className="chip-btn" aria-label={`Remove ${label}`} onClick={() => removeArtistId(a.id)}>×</button>
                </span>
              )
            })}
          </div>
        )}
        <ArtistPicker
          artists={bootstrap.artists}
          groupsByArtist={groupsByArtist}
          excludeIds={artistIds}
          value={artistQuery}
          placeholder="Search artist or type a new name to create inline..."
          creating={creatingArtist}
          onValueChange={setArtistQuery}
          onSelect={(a) => addArtistId(a.id)}
          onCreateNew={(typed) => void handleInlineCreateArtist(typed)}
        />
      </div>

      {/* Content tags (e.g. performance, talk, eng-sub) */}
      <div className="stack-sm">
        <span className="field-label">Content Tags (optional — e.g. performance, talk, eng-sub)</span>
        {tags.length > 0 && (
          <div className="chips">
            {tags.map((t) => (
              <span key={t} className="chip">
                #{t}
                <button type="button" className="chip-btn" aria-label={`Remove tag ${t}`} onClick={() => setTags((prev) => prev.filter((x) => x !== t))}>×</button>
              </span>
            ))}
          </div>
        )}
        <input
          className="input"
          placeholder="Type tag and press Enter (e.g. performance, talk)"
          value={tagQuery}
          onChange={(e) => setTagQuery(e.target.value)}
          onKeyDown={onTagKeyDown}
        />
        {suggestedTags.length > 0 && (
          <div className="chips">
            {suggestedTags.map((t) => (
              <button key={t} type="button" className="badge muted-pill clickable" onClick={() => addTag(t)}>
                + #{t}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Path + Suggested Path */}
      <div className="stack-sm">
        <div className="row between">
          <label className="field-label" htmlFor="media-path">Archive Folder Path (editable)</label>
          {pathDiffersLive && (
            <button
              type="button"
              className="btn small"
              onClick={() => { setPathValue(computedSuggestedPath); setPathCustom(false) }}
            >
              Use suggested
            </button>
          )}
        </div>
        <input
          id="media-path"
          className="input mono"
          placeholder="e.g. Archive-01/performance/TWICE/2023/"
          value={displayedPath}
          onChange={(e) => { setPathValue(e.target.value); setPathCustom(true) }}
        />
        {computedSuggestedPath && (
          <span className="hint">
            Suggested: <code className="mono-path">{computedSuggestedPath}</code>
            {pathDiffersLive ? ' (custom path)' : ' (matches suggestion)'}
          </span>
        )}
      </div>

      <label className="field">
        <span className="field-label">Notes (optional)</span>
        <textarea
          className="input"
          rows={2}
          placeholder="Quality, subtitle language, backup copy notes..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>

      <div className="row end">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy || !title.trim() || !mediaTypeId}>
          {busy ? 'Saving...' : submitLabel}
        </button>
      </div>
    </form>
  )
}
