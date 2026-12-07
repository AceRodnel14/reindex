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
import { formatRange } from '../archival'
import { ConfirmDialog, ErrorNote, errMsg, useAction } from './ui'

type Props = {
  bootstrap: Bootstrap
  onRefresh: () => void
  onUnauthorized: () => void
}

export function GroupsArtists({ bootstrap, onRefresh, onUnauthorized }: Props) {
  const [tab, setTab] = useState<'groups' | 'artists'>('groups')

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
      </div>

      {tab === 'groups' ? (
        <GroupsPanel bootstrap={bootstrap} onRefresh={onRefresh} onUnauthorized={onUnauthorized} />
      ) : (
        <ArtistsPanel bootstrap={bootstrap} onRefresh={onRefresh} onUnauthorized={onUnauthorized} />
      )}
    </section>
  )
}

function GroupsPanel({ bootstrap, onRefresh, onUnauthorized }: Props) {
  const [name, setName] = useState('')
  const [pathName, setPathName] = useState('')
  const [aliases, setAliases] = useState('')
  const [notes, setNotes] = useState('')
  const [editingGroup, setEditingGroup] = useState<Group | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Group | null>(null)
  const [expandedId, setExpandedId] = useState<number | null>(bootstrap.groups[0]?.id ?? null)
  const { busy, error, setError, run } = useAction()

  async function submitGroup(e: FormEvent) {
    e.preventDefault()
    const res = await run(async () => {
      if (editingGroup) {
        return updateGroup(editingGroup.id, { name, pathName, aliases, notes })
      }
      return createGroup({ name, pathName, aliases, notes })
    })
    if (res) {
      setName('')
      setPathName('')
      setAliases('')
      setNotes('')
      setEditingGroup(null)
      setExpandedId(res.id)
      onRefresh()
    }
  }

  function startEdit(g: Group) {
    setEditingGroup(g)
    setName(g.name)
    setPathName(g.pathName)
    setAliases(g.aliases)
    setNotes(g.notes)
    setError(null)
  }

  return (
    <div className="stack">
      <form className="card stack-sm" onSubmit={(e) => void submitGroup(e)}>
        <h2>{editingGroup ? `Edit Group: ${editingGroup.name}` : 'Add Group'}</h2>
        {error && <ErrorNote error={error} />}
        <div className="grid3">
          <label className="field">
            <span className="field-label">Group Name</span>
            <input className="input" placeholder="e.g. TWICE" value={name} onChange={(e) => setName(e.target.value)} required />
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
        <label className="field">
          <span className="field-label">Notes (optional)</span>
          <input className="input" placeholder="Sub-unit info, debut year..." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="row end">
          {editingGroup && (
            <button type="button" className="btn" onClick={() => { setEditingGroup(null); setName(''); setPathName(''); setAliases(''); setNotes('') }}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving...' : editingGroup ? 'Update Group' : 'Add Group'}
          </button>
        </div>
      </form>

      {bootstrap.groups.length === 0 ? (
        <div className="card empty"><p>No groups yet. Add your first group above to track member lineups and history.</p></div>
      ) : (
        <div className="stack-sm">
          {bootstrap.groups.map((g) => {
            const open = expandedId === g.id
            return (
              <div key={g.id} className="card stack-sm">
                <div className="row between">
                  <div>
                    <div className="row">
                      <h3>{g.name}</h3>
                      {g.pathName && <span className="badge muted-pill mono-path">/{g.pathName}/</span>}
                      <span className="badge">{g.memberships.length} {g.memberships.length === 1 ? 'member' : 'members'}</span>
                    </div>
                    {(g.aliases || g.notes) && (
                      <div className="sub-line">{[g.aliases, g.notes].filter(Boolean).join(' · ')}</div>
                    )}
                  </div>
                  <div className="row">
                    <button type="button" className="btn small" onClick={() => setExpandedId(open ? null : g.id)}>
                      {open ? 'Hide roster' : 'Manage roster'}
                    </button>
                    <button type="button" className="btn small" onClick={() => startEdit(g)}>Edit</button>
                    <button type="button" className="btn small danger" onClick={() => setDeleteTarget(g)}>Delete</button>
                  </div>
                </div>
                {open && (
                  <MembershipEditor
                    group={g}
                    artists={bootstrap.artists}
                    onRefresh={onRefresh}
                    onUnauthorized={onUnauthorized}
                  />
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
  onRefresh,
  onUnauthorized,
}: {
  group: Group
  artists: Artist[]
  onRefresh: () => void
  onUnauthorized: () => void
}) {
  const [artistInput, setArtistInput] = useState('')
  const [selectedArtistId, setSelectedArtistId] = useState<number | null>(null)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [notes, setNotes] = useState('')
  const [editing, setEditing] = useState<Membership | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const matchingArtists = useMemo(() => {
    const q = artistInput.trim().toLowerCase()
    if (!q) return artists.slice(0, 10)
    return artists.filter((a) => a.name.toLowerCase().includes(q) || a.aliases.toLowerCase().includes(q)).slice(0, 10)
  }, [artists, artistInput])

  async function submitMember(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      let aid = selectedArtistId
      const typed = artistInput.trim()
      if (!aid) {
        const exact = artists.find((a) => a.name.toLowerCase() === typed.toLowerCase())
        if (exact) {
          aid = exact.id
        } else if (typed) {
          const created = await createArtist({ name: typed, aliases: '', notes: '' })
          aid = created.id
        }
      }
      if (!aid) {
        setError('Pick or type an artist name.')
        return
      }
      if (editing) {
        await updateMembership(editing.id, { artistId: aid, startDate, endDate, notes })
      } else {
        await addMembership(group.id, { artistId: aid, startDate, endDate, notes })
      }
      setArtistInput('')
      setSelectedArtistId(null)
      setStartDate('')
      setEndDate('')
      setNotes('')
      setEditing(null)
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
    setStartDate(m.startDate)
    setEndDate(m.endDate)
    setNotes(m.notes)
    setError(null)
  }

  return (
    <div className="stack-sm roster-box">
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
            {group.memberships.map((m) => (
              <tr key={m.id}>
                <td data-label="Artist"><strong>{m.artistName}</strong></td>
                <td data-label="Active Period" className="mono-path">{formatRange(m.startDate, m.endDate)}</td>
                <td data-label="Notes">{m.notes || <span className="muted">—</span>}</td>
                <td>
                  <div className="actions">
                    <button type="button" className="btn small" onClick={() => startEditMember(m)} disabled={busy}>Edit</button>
                    <button type="button" className="btn small danger" onClick={() => void removeMember(m.id)} disabled={busy}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form className="stack-sm" onSubmit={(e) => void submitMember(e)}>
        <div className="grid3">
          <label className="field">
            <span className="field-label">{editing ? 'Edit Member' : 'Add Member (existing or new name)'}</span>
            <input
              className="input"
              list={`artists-list-${group.id}`}
              placeholder="Pick or type new artist name"
              value={artistInput}
              onChange={(e) => {
                const v = e.target.value
                setArtistInput(v)
                const match = artists.find((a) => a.name.toLowerCase() === v.trim().toLowerCase())
                setSelectedArtistId(match ? match.id : null)
              }}
              required
            />
            <datalist id={`artists-list-${group.id}`}>
              {matchingArtists.map((a) => <option key={a.id} value={a.name} />)}
            </datalist>
          </label>
          <label className="field">
            <span className="field-label">Joined (YYYY, YYMMDD, or YYYY-MM-DD)</span>
            <input className="input mono" placeholder="optional, e.g. 2015 or 151020" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Left (blank = still active)</span>
            <input className="input mono" placeholder="optional, e.g. 2022 or 220501" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
        </div>
        <div className="row between">
          <input className="input flex1" placeholder="Optional note (e.g. hiatus, subunit, re-joined)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="row">
            {editing && (
              <button type="button" className="btn small" onClick={() => { setEditing(null); setArtistInput(''); setSelectedArtistId(null); setStartDate(''); setEndDate(''); setNotes('') }}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn primary small" disabled={busy || !artistInput.trim()}>
              {editing ? 'Update stint' : '+ Add member'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

function ArtistsPanel({ bootstrap, onRefresh }: Props) {
  const [name, setName] = useState('')
  const [aliases, setAliases] = useState('')
  const [notes, setNotes] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Artist | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Artist | null>(null)
  const { busy, error, setError, run } = useAction()

  const groupsByArtist = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const g of bootstrap.groups) {
      for (const m of g.memberships) {
        const list = map.get(m.artistId) ?? []
        const label = m.startDate || m.endDate ? `${g.name} (${formatRange(m.startDate, m.endDate)})` : g.name
        if (!list.includes(label)) list.push(label)
        map.set(m.artistId, list)
      }
    }
    return map
  }, [bootstrap.groups])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return bootstrap.artists
    return bootstrap.artists.filter((a) => a.name.toLowerCase().includes(q) || a.aliases.toLowerCase().includes(q))
  }, [bootstrap.artists, search])

  async function submitArtist(e: FormEvent) {
    e.preventDefault()
    const ok = await run(async () => {
      if (editing) await updateArtist(editing.id, { name, aliases, notes })
      else await createArtist({ name, aliases, notes })
      return true
    })
    if (ok) {
      setName('')
      setAliases('')
      setNotes('')
      setEditing(null)
      onRefresh()
    }
  }

  return (
    <div className="stack">
      <form className="card stack-sm" onSubmit={(e) => void submitArtist(e)}>
        <h2>{editing ? `Edit Artist: ${editing.name}` : 'Add Standalone or Group Artist'}</h2>
        <span className="hint">Artists do not have to belong to a group (e.g. actresses, soloists, MCs). You can also create artists inline while adding media.</span>
        {error && <ErrorNote error={error} />}
        <div className="grid3">
          <label className="field">
            <span className="field-label">Artist Name</span>
            <input className="input" placeholder="e.g. IU or Park Eun-bin" value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="field">
            <span className="field-label">Aliases (optional)</span>
            <input className="input" placeholder="Stage name, birth name..." value={aliases} onChange={(e) => setAliases(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Notes (optional)</span>
            <input className="input" placeholder="Actress, soloist..." value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
        </div>
        <div className="row end">
          {editing && (
            <button type="button" className="btn" onClick={() => { setEditing(null); setName(''); setAliases(''); setNotes('') }}>Cancel</button>
          )}
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving...' : editing ? 'Update Artist' : 'Add Artist'}
          </button>
        </div>
      </form>

      <div className="card table-card">
        <div className="card-toolbar">
          <input className="input" type="search" placeholder="Filter artists..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Groups</th>
              <th>Aliases / Notes</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((a) => {
              const gList = groupsByArtist.get(a.id) ?? []
              return (
                <tr key={a.id}>
                  <td data-label="Name"><strong>{a.name}</strong></td>
                  <td data-label="Groups">
                    {gList.length > 0 ? (
                      <div className="chips">
                        {gList.map((gl) => <span key={gl} className="badge">{gl}</span>)}
                      </div>
                    ) : (
                      <span className="badge muted-pill">Solo / Independent</span>
                    )}
                  </td>
                  <td data-label="Aliases / Notes">
                    {[a.aliases, a.notes].filter(Boolean).join(' · ') || <span className="muted">—</span>}
                  </td>
                  <td>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => { setEditing(a); setName(a.name); setAliases(a.aliases); setNotes(a.notes); setError(null) }}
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
        {filtered.length === 0 && <div className="empty"><p>No artists found.</p></div>}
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
