import { useMemo, useState, type FormEvent } from 'react'

import {
  addMembership,
  createArtist,
  createGroup,
  deleteArtist,
  deleteGroup,
  deleteMembership,
  UnauthorizedError,
  updateArtist,
  updateGroup,
  updateMembership,
  type Artist,
  type Bootstrap,
  type Group,
  type Membership,
} from '../api'
import {
  buildLanguageOptions,
  effectiveMembershipRange,
  formatRange,
  normalizeOptionalLanguage,
  resolveArtistLanguage,
} from '../archival'
import { buildGroupsByArtist, validatePhotoUrl } from '../artist'
import {
  loadRecentCache,
  orderByRecentIds,
  orderByRecentStrings,
  recordRecentArtists,
  recordRecentGroups,
  recordRecentLanguage,
} from '../recent'
import { ArtistAvatar, ArtistPicker, ArtistProfileModal } from './ArtistParts'
import { ConfirmDialog, ErrorNote, Icon, Modal, errMsg, useAction } from './ui'

type Props = {
  bootstrap: Bootstrap
  onRefresh: () => void
  onUnauthorized: () => void
  onViewArtistMedia?: (artistId: number) => void
}

export function GroupsArtists({ bootstrap, onRefresh, onUnauthorized, onViewArtistMedia }: Props) {
  const [tab, setTab] = useState<'groups' | 'artists'>('groups')
  const [profileArtist, setProfileArtist] = useState<Artist | null>(null)
  const [groupModal, setGroupModal] = useState<{ mode: 'add' } | { mode: 'edit'; group: Group } | null>(null)
  const [artistModal, setArtistModal] = useState<{ mode: 'add' } | { mode: 'edit'; artist: Artist } | null>(null)
  // Start all group cards collapsed so opening the Groups tab loads zero member images.
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<number>>(() => new Set())
  const [recent, setRecent] = useState(() => loadRecentCache())

  const groupsByArtist = useMemo(
    () => buildGroupsByArtist(bootstrap.groups, false),
    [bootstrap.groups],
  )
  const groupsByArtistWithDates = useMemo(
    () => buildGroupsByArtist(bootstrap.groups, true),
    [bootstrap.groups],
  )
  const artistsById = useMemo(
    () => new Map(bootstrap.artists.map((a) => [a.id, a])),
    [bootstrap.artists],
  )
  const orderedArtists = useMemo(
    () => orderByRecentIds(bootstrap.artists, recent.artists),
    [bootstrap.artists, recent.artists],
  )
  const languageOptions = useMemo(
    () => orderByRecentStrings(buildLanguageOptions(bootstrap), recent.languages),
    [bootstrap, recent.languages],
  )

  const liveProfileArtist = profileArtist ? (artistsById.get(profileArtist.id) ?? profileArtist) : null
  const liveProfileLanguage = liveProfileArtist ? resolveArtistLanguage(liveProfileArtist, bootstrap.groups) : undefined

  function toggleGroupExpanded(id: number) {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <section className="stack">
      <div className="row between">
        <div className="seg" role="tablist" aria-label="Groups and Artists">
          <button type="button" role="tab" aria-selected={tab === 'groups'} className={tab === 'groups' ? 'on' : ''} onClick={() => setTab('groups')}>
            Groups ({bootstrap.groups.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === 'artists'} className={tab === 'artists' ? 'on' : ''} onClick={() => setTab('artists')}>
            Artists ({bootstrap.artists.length})
          </button>
        </div>
        {tab === 'groups' ? (
          <button type="button" className="btn primary" onClick={() => setGroupModal({ mode: 'add' })}>
            + Add Group
          </button>
        ) : (
          <button type="button" className="btn primary" onClick={() => setArtistModal({ mode: 'add' })}>
            + Add Artist
          </button>
        )}
      </div>

      {tab === 'groups' ? (
        <GroupsPanel
          bootstrap={bootstrap}
          orderedArtists={orderedArtists}
          artistsById={artistsById}
          groupsByArtist={groupsByArtist}
          expandedIds={expandedGroupIds}
          onToggleExpanded={toggleGroupExpanded}
          onAddGroup={() => setGroupModal({ mode: 'add' })}
          onEditGroup={(g) => setGroupModal({ mode: 'edit', group: g })}
          onSelectProfile={setProfileArtist}
          onRefresh={onRefresh}
          onUnauthorized={onUnauthorized}
        />
      ) : (
        <ArtistsPanel
          bootstrap={bootstrap}
          groupsByArtistWithDates={groupsByArtistWithDates}
          onAddArtist={() => setArtistModal({ mode: 'add' })}
          onEditArtist={(a) => setArtistModal({ mode: 'edit', artist: a })}
          onSelectProfile={setProfileArtist}
          onRefresh={onRefresh}
        />
      )}

      {groupModal && (
        <Modal
          title={groupModal.mode === 'edit' ? `Edit Group: ${groupModal.group.name}` : 'Add Group'}
          wide
          onClose={() => setGroupModal(null)}
        >
          <GroupForm
            editing={groupModal.mode === 'edit' ? groupModal.group : null}
            onCancel={() => setGroupModal(null)}
            onUnauthorized={onUnauthorized}
            onSaved={(saved) => {
              const wasCreate = groupModal.mode === 'add'
              recordRecentGroups([saved.id])
              if (saved.language) recordRecentLanguage(saved.language)
              setRecent(loadRecentCache())
              setGroupModal(null)
              if (wasCreate) {
                setExpandedGroupIds((prev) => new Set(prev).add(saved.id))
              }
              onRefresh()
            }}
          />
        </Modal>
      )}

      {artistModal && (
        <Modal
          title={artistModal.mode === 'edit' ? `Edit Artist: ${artistModal.artist.name}` : 'Add Artist'}
          wide
          onClose={() => setArtistModal(null)}
        >
          <ArtistForm
            editing={artistModal.mode === 'edit' ? artistModal.artist : null}
            groups={bootstrap.groups}
            onCancel={() => setArtistModal(null)}
            onUnauthorized={onUnauthorized}
            onSaved={(saved) => {
              recordRecentArtists([saved.id])
              if (saved.language) recordRecentLanguage(saved.language)
              setRecent(loadRecentCache())
              setArtistModal(null)
              onRefresh()
            }}
          />
        </Modal>
      )}

      {liveProfileArtist && (
        <ArtistProfileModal
          artist={liveProfileArtist}
          groups={groupsByArtistWithDates.get(liveProfileArtist.id) ?? []}
          resolvedLanguage={liveProfileLanguage}
          onClose={() => setProfileArtist(null)}
          onEdit={(artist) => setArtistModal({ mode: 'edit', artist })}
          onViewMedia={onViewArtistMedia}
        />
      )}

      <datalist id="entity-language-options">
        {languageOptions.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
    </section>
  )
}

function GroupForm({
  editing,
  onCancel,
  onSaved,
  onUnauthorized,
}: {
  editing: Group | null
  onCancel: () => void
  onSaved: (group: Group) => void
  onUnauthorized: () => void
}) {
  const [name, setName] = useState(editing?.name ?? '')
  const [pathName, setPathName] = useState(editing?.pathName ?? '')
  const [aliases, setAliases] = useState(editing?.aliases ?? '')
  const [debutDate, setDebutDate] = useState(editing?.debutDate ?? '')
  const [disbandDate, setDisbandDate] = useState(editing?.disbandDate ?? '')
  const [language, setLanguage] = useState(editing?.language ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const { busy, error, setError, run } = useAction()

  const languageValidationError = language.trim() && normalizeOptionalLanguage(language) === null
    ? 'Language must be a 3-letter code (e.g. kor, eng, int).'
    : null

  async function submitGroup(e: FormEvent) {
    e.preventDefault()
    const normLang = normalizeOptionalLanguage(language)
    if (normLang === null) {
      setError('Language must be a 3-letter code (e.g. kor, eng, int).')
      return
    }
    const payload = { name, pathName, aliases, debutDate, disbandDate, language: normLang, notes }
    const res = await run(async () => {
      try {
        if (editing) {
          return await updateGroup(editing.id, payload)
        }
        return await createGroup(payload)
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          onUnauthorized()
          return null
        }
        throw err
      }
    })
    if (res) {
      onSaved(res)
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void submitGroup(e)}>
      {error && <ErrorNote error={error} />}
      <div className="grid3">
        <label className="field">
          <span className="field-label">Group Name</span>
          <input className="input" placeholder="e.g. TWICE" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          <span className="field-label">Folder Name Override (optional)</span>
          <input className="input mono" placeholder="Defaults to group name" value={pathName} onChange={(e) => setPathName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Aliases (optional)</span>
          <input className="input" placeholder="Comma-separated search aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
        </label>
      </div>
      <div className="grid3">
        <label className="field">
          <span className="field-label">Language (3-letter, optional — members inherit)</span>
          <input
            className="input mono"
            list="entity-language-options"
            maxLength={3}
            placeholder="e.g. kor, eng, jpn"
            value={language}
            aria-invalid={Boolean(languageValidationError)}
            onChange={(e) => setLanguage(e.target.value)}
            onBlur={() => {
              const cleaned = language.trim().toLowerCase()
              if (cleaned !== language) setLanguage(cleaned)
            }}
          />
          {languageValidationError && <span className="field-error">{languageValidationError}</span>}
        </label>
        <label className="field">
          <span className="field-label">Debut Date (optional — YYYY, YYMMDD, or YYYY-MM-DD)</span>
          <input className="input mono" placeholder="Default joined date, e.g. 211201" value={debutDate} onChange={(e) => setDebutDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Disband Date (optional — blank = active)</span>
          <input className="input mono" placeholder="Default left date, e.g. 210429" value={disbandDate} onChange={(e) => setDisbandDate(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span className="field-label">Notes (optional)</span>
        <input className="input" placeholder="Sub-unit info, label..." value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="row end">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={busy || !name.trim() || Boolean(languageValidationError)}>
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Group'}
        </button>
      </div>
    </form>
  )
}

function GroupsPanel({
  bootstrap,
  orderedArtists,
  artistsById,
  groupsByArtist,
  expandedIds,
  onToggleExpanded,
  onAddGroup,
  onEditGroup,
  onSelectProfile,
  onRefresh,
  onUnauthorized,
}: {
  bootstrap: Bootstrap
  orderedArtists: Artist[]
  artistsById: Map<number, Artist>
  groupsByArtist: Map<number, string[]>
  expandedIds: Set<number>
  onToggleExpanded: (id: number) => void
  onAddGroup: () => void
  onEditGroup: (group: Group) => void
  onSelectProfile: (artist: Artist) => void
  onRefresh: () => void
  onUnauthorized: () => void
}) {
  const [deleteTarget, setDeleteTarget] = useState<Group | null>(null)

  return (
    <div className="stack">
      {bootstrap.groups.length === 0 ? (
        <div className="card empty">
          <p>No groups yet. Add your first group to track member lineups and history.</p>
          <button type="button" className="btn primary" onClick={onAddGroup}>
            + Add your first group
          </button>
        </div>
      ) : (
        <div className="stack-sm">
          {bootstrap.groups.map((g) => {
            const open = expandedIds.has(g.id)
            return (
              <div key={g.id} className={open ? 'card group-card open' : 'card group-card'}>
                <div className="group-card-head">
                  <div className="group-head-main">
                    <button
                      type="button"
                      className="group-toggle"
                      aria-expanded={open}
                      onClick={() => onToggleExpanded(g.id)}
                    >
                      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} />
                      <span className="group-toggle-name">{g.name}</span>
                      {g.pathName && <span className="badge muted-pill mono-path">/{g.pathName}/</span>}
                      {g.language && (
                        <span className="badge muted-pill mono-path" title="Default language for this group and its members">
                          {g.language}
                        </span>
                      )}
                      <span className="badge">{g.memberships.length} {g.memberships.length === 1 ? 'member' : 'members'}</span>
                      {(g.debutDate || g.disbandDate) && (
                        <span className="badge muted-pill mono-path">{formatRange(g.debutDate, g.disbandDate)}</span>
                      )}
                    </button>
                    {(g.aliases || g.notes) && (
                      <div className="sub-line group-sub">{[g.aliases, g.notes].filter(Boolean).join(' · ')}</div>
                    )}
                  </div>
                  <div className="row">
                    <button type="button" className="btn small" onClick={() => onToggleExpanded(g.id)}>
                      {open ? 'Hide roster' : 'Show roster'}
                    </button>
                    <button type="button" className="btn small" onClick={() => onEditGroup(g)}>Edit</button>
                    <button type="button" className="btn small danger" onClick={() => setDeleteTarget(g)}>Delete</button>
                  </div>
                </div>
                {open && (
                  <div className="group-card-body">
                    <MembershipEditor
                      group={g}
                      artists={orderedArtists}
                      artistsById={artistsById}
                      groupsByArtist={groupsByArtist}
                      onSelectProfile={onSelectProfile}
                      onRefresh={onRefresh}
                      onUnauthorized={onUnauthorized}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete group"
          message={<>Delete <strong>{deleteTarget.name}</strong> and its membership history? Individual artists and media entries will remain.</>}
          confirmLabel="Delete"
          onConfirm={async () => {
            await deleteGroup(deleteTarget.id)
            onRefresh()
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}

function MembershipEditor({
  group,
  artists,
  artistsById,
  groupsByArtist,
  onSelectProfile,
  onRefresh,
  onUnauthorized,
}: {
  group: Group
  artists: Artist[]
  artistsById: Map<number, Artist>
  groupsByArtist: Map<number, string[]>
  onSelectProfile: (artist: Artist) => void
  onRefresh: () => void
  onUnauthorized: () => void
}) {
  const [artistInput, setArtistInput] = useState('')
  const [selectedArtistId, setSelectedArtistId] = useState<number | null>(null)
  const [newAliases, setNewAliases] = useState('')
  const [newLanguage, setNewLanguage] = useState('')
  const [newPhotoUrl, setNewPhotoUrl] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [notes, setNotes] = useState('')
  const [editing, setEditing] = useState<Membership | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedArtist = selectedArtistId ? (artistsById.get(selectedArtistId) ?? null) : null
  const trimmedInput = artistInput.trim()

  // Show inline other-names/language/photo inputs whenever adding a new member (hidden only when editing a stint or after picking an existing artist).
  const showNewArtistFields = !editing && !selectedArtistId
  const newPhotoValidationError = newPhotoUrl.trim() ? validatePhotoUrl(newPhotoUrl) : null
  const newLanguageValidationError = newLanguage.trim() && normalizeOptionalLanguage(newLanguage) === null
    ? 'Language must be a 3-letter code (e.g. kor, eng, int).'
    : null

  function resetForm() {
    setArtistInput('')
    setSelectedArtistId(null)
    setNewAliases('')
    setNewLanguage('')
    setNewPhotoUrl('')
    setStartDate('')
    setEndDate('')
    setNotes('')
    setEditing(null)
  }

  async function submitMember(e: FormEvent) {
    e.preventDefault()
    setError(null)
    let aid = selectedArtistId
    const typed = trimmedInput

    if (!aid && !typed) {
      setError('Pick an artist or type a new artist name.')
      return
    }
    let normalizedNewLang = ''
    if (!aid) {
      const photoErr = validatePhotoUrl(newPhotoUrl)
      if (photoErr) {
        setError(photoErr)
        return
      }
      const parsedLang = normalizeOptionalLanguage(newLanguage)
      if (parsedLang === null) {
        setError('Language must be a 3-letter code (e.g. kor, eng, int).')
        return
      }
      normalizedNewLang = parsedLang
    }

    setBusy(true)
    try {
      if (!aid) {
        const created = await createArtist({
          name: typed,
          aliases: newAliases,
          photoUrl: newPhotoUrl,
          language: normalizedNewLang,
          notes: '',
        })
        aid = created.id
      }
      if (editing) {
        await updateMembership(editing.id, { artistId: aid, startDate, endDate, notes })
      } else {
        await addMembership(group.id, { artistId: aid, startDate, endDate, notes })
      }
      resetForm()
      onRefresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized()
      else setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  async function removeMember(id: number) {
    setBusy(true)
    setError(null)
    try {
      await deleteMembership(id)
      onRefresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized()
      else setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  function startEditMember(m: Membership) {
    setEditing(m)
    setSelectedArtistId(m.artistId)
    setArtistInput(m.artistName)
    setNewAliases('')
    setNewLanguage('')
    setNewPhotoUrl('')
    setStartDate(m.startDate)
    setEndDate(m.endDate)
    setNotes(m.notes)
    setError(null)
  }

  return (
    <div className="stack-sm">
      {error && <ErrorNote error={error} />}
      {group.memberships.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Artist</th>
              <th>Active Period</th>
              <th>Notes</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {group.memberships.map((m) => {
              const artist = artistsById.get(m.artistId)
              const eff = effectiveMembershipRange(m, group)
              return (
                <tr key={m.id}>
                  <td data-label="Artist">
                    <div className="roster-artist">
                      <ArtistAvatar
                        name={artist?.name ?? m.artistName}
                        photoUrl={artist?.photoUrl ?? ''}
                        size="sm"
                      />
                      <div>
                        <span className="artist-name-cell">
                          {artist ? (
                            <button
                              type="button"
                              className="artist-name-btn"
                              onClick={() => onSelectProfile(artist)}
                            >
                              {artist.name}
                            </button>
                          ) : (
                            <strong>{m.artistName}</strong>
                          )}
                          {artist?.language ? (
                            <span className="badge mono-path" title="Custom artist language">{artist.language}</span>
                          ) : group.language ? (
                            <span className="badge muted-pill mono-path" title={`Inherited from ${group.name}`}>{group.language}</span>
                          ) : null}
                        </span>
                        {artist?.aliases && <div className="sub-line">{artist.aliases}</div>}
                      </div>
                    </div>
                  </td>
                  <td data-label="Active Period" className="mono-path">{formatRange(eff.startDate, eff.endDate)}</td>
                  <td data-label="Notes">{m.notes || <span className="muted">—</span>}</td>
                  <td>
                    <div className="actions">
                      <button type="button" className="btn small" onClick={() => startEditMember(m)} disabled={busy}>Edit</button>
                      <button type="button" className="btn small danger" onClick={() => void removeMember(m.id)} disabled={busy}>Remove</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <form className="stack-sm" onSubmit={(e) => void submitMember(e)}>
        <div className="grid3">
          <div className="field">
            <span className="field-label">{editing ? 'Edit Member' : 'Add Member (existing or new artist)'}</span>
            <ArtistPicker
              artists={artists}
              groupsByArtist={groupsByArtist}
              value={artistInput}
              placeholder="Search artist or type new name..."
              required
              selectOnEnter={false}
              onValueChange={(v) => {
                setArtistInput(v)
                setSelectedArtistId(null)
                setError(null)
              }}
              onSelect={(a) => {
                setSelectedArtistId(a.id)
                setArtistInput(a.name)
                setNewAliases('')
                setNewLanguage('')
                setNewPhotoUrl('')
                setError(null)
              }}
              onCreateNew={editing ? undefined : (typed) => {
                setSelectedArtistId(null)
                setArtistInput(typed)
                setError(null)
              }}
            />
            {selectedArtist && (
              <div className="picked-artist">
                <ArtistAvatar name={selectedArtist.name} photoUrl={selectedArtist.photoUrl} size="sm" />
                <span className="small-meta">
                  Selected: <strong>{selectedArtist.name}</strong>
                  {selectedArtist.aliases ? ` · ${selectedArtist.aliases}` : ''}
                </span>
                {!editing && (
                  <button
                    type="button"
                    className="btn small ghost"
                    onClick={() => {
                      setSelectedArtistId(null)
                    }}
                  >
                    Create new instead
                  </button>
                )}
              </div>
            )}
          </div>
          <label className="field">
            <span className="field-label">
              {group.debutDate ? `Joined (blank = debut ${group.debutDate})` : 'Joined (YYYY, YYMMDD, or YYYY-MM-DD)'}
            </span>
            <input
              className="input mono"
              placeholder={group.debutDate ? `Defaults to ${group.debutDate}` : 'optional, e.g. 2015 or 151020'}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">
              {group.disbandDate ? `Left (blank = disband ${group.disbandDate})` : 'Left (blank = still active)'}
            </span>
            <input
              className="input mono"
              placeholder={group.disbandDate ? `Defaults to ${group.disbandDate}` : 'optional, e.g. 2022 or 220501'}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </label>
        </div>

        {showNewArtistFields && (
          <div className="new-artist-box grid3">
            <label className="field">
              <span className="field-label">Other Names (optional)</span>
              <input
                className="input"
                placeholder="Birth name, other stage name, nickname..."
                value={newAliases}
                onChange={(e) => setNewAliases(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">
                {group.language ? `Language (blank = inherits ${group.language})` : 'Language (3-letter, optional)'}
              </span>
              <input
                className="input mono"
                list="entity-language-options"
                maxLength={3}
                placeholder={group.language ? `Inherits ${group.language}` : 'e.g. kor, eng, jpn'}
                value={newLanguage}
                aria-invalid={Boolean(newLanguageValidationError)}
                onChange={(e) => setNewLanguage(e.target.value)}
                onBlur={() => {
                  const cleaned = newLanguage.trim().toLowerCase()
                  if (cleaned !== newLanguage) setNewLanguage(cleaned)
                }}
              />
              {newLanguageValidationError && <span className="field-error">{newLanguageValidationError}</span>}
            </label>
            <label className="field">
              <span className="field-label">Photo URL (optional — jpg, png, webp)</span>
              <input
                className="input"
                type="url"
                placeholder="https://.../photo.jpg"
                value={newPhotoUrl}
                aria-invalid={Boolean(newPhotoValidationError)}
                onChange={(e) => setNewPhotoUrl(e.target.value)}
              />
              {newPhotoValidationError && <span className="field-error">{newPhotoValidationError}</span>}
            </label>
          </div>
        )}

        <div className="row between">
          <input className="input flex1" placeholder="Optional membership note (e.g. hiatus, subunit, re-joined)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="row">
            {editing && (
              <button type="button" className="btn small" onClick={resetForm}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn primary small" disabled={busy || !trimmedInput || Boolean(newPhotoValidationError) || Boolean(newLanguageValidationError)}>
              {editing ? 'Update stint' : '+ Add member'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

function ArtistForm({
  editing,
  groups,
  onCancel,
  onSaved,
  onUnauthorized,
}: {
  editing: Artist | null
  groups: Group[]
  onCancel: () => void
  onSaved: (artist: Artist) => void
  onUnauthorized: () => void
}) {
  const [name, setName] = useState(editing?.name ?? '')
  const [aliases, setAliases] = useState(editing?.aliases ?? '')
  const [language, setLanguage] = useState(editing?.language ?? '')
  const [photoUrl, setPhotoUrl] = useState(editing?.photoUrl ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [previewOpen, setPreviewOpen] = useState(false)
  const { busy, error, setError, run } = useAction()

  const inherited = useMemo(
    () => (editing ? resolveArtistLanguage({ id: editing.id, language: '' }, groups) : { language: '', inheritedFrom: null }),
    [editing, groups],
  )
  const photoValidationError = photoUrl.trim() ? validatePhotoUrl(photoUrl) : null
  const languageValidationError = language.trim() && normalizeOptionalLanguage(language) === null
    ? 'Language must be a 3-letter code (e.g. kor, eng, int).'
    : null

  async function submitArtist(e: FormEvent) {
    e.preventDefault()
    const photoErr = validatePhotoUrl(photoUrl)
    if (photoErr) {
      setError(photoErr)
      return
    }
    const normLang = normalizeOptionalLanguage(language)
    if (normLang === null) {
      setError('Language must be a 3-letter code (e.g. kor, eng, int).')
      return
    }
    const saved = await run(async () => {
      try {
        if (editing) return await updateArtist(editing.id, { name, aliases, photoUrl, language: normLang, notes })
        return await createArtist({ name, aliases, photoUrl, language: normLang, notes })
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          onUnauthorized()
          return null
        }
        throw err
      }
    })
    if (saved) {
      onSaved(saved)
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void submitArtist(e)}>
      <span className="hint">Artists do not have to belong to a group (e.g. actresses, soloists, MCs).</span>
      {error && <ErrorNote error={error} />}
      <div className="grid3">
        <label className="field">
          <span className="field-label">Artist Name</span>
          <input className="input" placeholder="e.g. IU or Park Eun-bin" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </label>
        <label className="field">
          <span className="field-label">Other Names (optional)</span>
          <input className="input" placeholder="Birth name, other stage name, nickname..." value={aliases} onChange={(e) => setAliases(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">
            {inherited.language ? `Language (blank = inherits ${inherited.language})` : 'Language (3-letter, optional)'}
          </span>
          <input
            className="input mono"
            list="entity-language-options"
            maxLength={3}
            placeholder={inherited.language ? `Inherits ${inherited.language}` : 'e.g. kor, eng, jpn'}
            value={language}
            aria-invalid={Boolean(languageValidationError)}
            onChange={(e) => setLanguage(e.target.value)}
            onBlur={() => {
              const cleaned = language.trim().toLowerCase()
              if (cleaned !== language) setLanguage(cleaned)
            }}
          />
          {languageValidationError ? (
            <span className="field-error">{languageValidationError}</span>
          ) : inherited.inheritedFrom ? (
            <span className="hint">Inherited from {inherited.inheritedFrom}. Setting a language here only applies to this artist.</span>
          ) : null}
        </label>
      </div>
      <div className="photo-field-row">
        <label className="field flex1">
          <span className="field-label">Photo URL (optional — jpg, png, webp)</span>
          <input
            className="input"
            type="url"
            placeholder="https://example.com/artist.jpg"
            value={photoUrl}
            aria-invalid={Boolean(photoValidationError)}
            onChange={(e) => {
              setPhotoUrl(e.target.value)
              if (!e.target.value.trim()) setPreviewOpen(false)
            }}
          />
          {photoValidationError && <span className="field-error">{photoValidationError}</span>}
        </label>
        {photoUrl.trim() && !photoValidationError && (
          <button
            type="button"
            className="btn small photo-preview-btn"
            onClick={() => setPreviewOpen((v) => !v)}
          >
            {previewOpen ? 'Hide preview' : 'Preview'}
          </button>
        )}
        {previewOpen && photoUrl.trim() && !photoValidationError && (
          <ArtistAvatar name={name || 'Preview'} photoUrl={photoUrl} size="md" />
        )}
      </div>
      <label className="field">
        <span className="field-label">Notes (optional)</span>
        <input className="input" placeholder="Actress, soloist..." value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="row end">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy || !name.trim() || Boolean(photoValidationError) || Boolean(languageValidationError)}>
          {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Artist'}
        </button>
      </div>
    </form>
  )
}

function ArtistsPanel({
  bootstrap,
  groupsByArtistWithDates,
  onAddArtist,
  onEditArtist,
  onSelectProfile,
  onRefresh,
}: {
  bootstrap: Bootstrap
  groupsByArtistWithDates: Map<number, string[]>
  onAddArtist: () => void
  onEditArtist: (artist: Artist) => void
  onSelectProfile: (artist: Artist) => void
  onRefresh: () => void
}) {
  const [search, setSearch] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Artist | null>(null)

  const resolvedLanguages = useMemo(
    () => new Map(bootstrap.artists.map((a) => [a.id, resolveArtistLanguage(a, bootstrap.groups)])),
    [bootstrap.artists, bootstrap.groups],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return bootstrap.artists
    return bootstrap.artists.filter((a) => {
      if (a.name.toLowerCase().includes(q) || a.aliases.toLowerCase().includes(q) || a.notes.toLowerCase().includes(q)) {
        return true
      }
      const resolvedLang = resolvedLanguages.get(a.id)?.language ?? ''
      if (resolvedLang && resolvedLang.includes(q)) return true
      const gs = groupsByArtistWithDates.get(a.id) ?? []
      return gs.some((g) => g.toLowerCase().includes(q))
    })
  }, [bootstrap.artists, groupsByArtistWithDates, resolvedLanguages, search])

  return (
    <div className="stack">
      <div className="card table-card">
        <div className="card-toolbar">
          <input className="input" type="search" placeholder="Filter artists by name, other names, group, language, or notes..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Groups</th>
              <th>Language</th>
              <th>Other Names / Notes</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((a) => {
              const gList = groupsByArtistWithDates.get(a.id) ?? []
              const resolvedLang = resolvedLanguages.get(a.id)
              return (
                <tr
                  key={a.id}
                  className="artist-row-clickable"
                  onClick={() => onSelectProfile(a)}
                >
                  <td data-label="Name">
                    <span className="artist-name-cell">
                      <button
                        type="button"
                        className="artist-name-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          onSelectProfile(a)
                        }}
                      >
                        {a.name}
                      </button>
                      {a.photoUrl && (
                        <span className="photo-flag" title="Photo attached (click row to view profile)" aria-label="Has photo">
                          <Icon name="image" size={14} />
                        </span>
                      )}
                    </span>
                  </td>
                  <td data-label="Groups">
                    {gList.length > 0 ? (
                      <div className="chips">
                        {gList.map((gl) => <span key={gl} className="badge">{gl}</span>)}
                      </div>
                    ) : (
                      <span className="badge muted-pill">Solo / Independent</span>
                    )}
                  </td>
                  <td data-label="Language">
                    {resolvedLang?.language ? (
                      <span
                        className={resolvedLang.inheritedFrom ? 'badge muted-pill mono-path' : 'badge mono-path'}
                        title={resolvedLang.inheritedFrom ? `Inherited from ${resolvedLang.inheritedFrom}` : 'Custom artist language'}
                      >
                        {resolvedLang.language}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td data-label="Other Names / Notes">
                    {[a.aliases, a.notes].filter(Boolean).join(' · ') || <span className="muted">—</span>}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => onEditArtist(a)}
                      >
                        Edit
                      </button>
                      <button type="button" className="btn small danger" onClick={() => setDeleteTarget(a)}>Delete</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="empty">
            <p>{search.trim() ? 'No artists match the current filter.' : 'No artists yet.'}</p>
            {!search.trim() && (
              <button type="button" className="btn primary" onClick={onAddArtist}>
                + Add your first artist
              </button>
            )}
          </div>
        )}
      </div>

      {deleteTarget && (
        <ConfirmDialog
          title="Delete artist"
          message={<>Delete <strong>{deleteTarget.name}</strong>? Their group memberships and artist tags on media will be removed.</>}
          confirmLabel="Delete"
          onConfirm={async () => {
            await deleteArtist(deleteTarget.id)
            onRefresh()
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}
