import { useMemo, useState, type KeyboardEvent } from 'react'

import type { Artist } from '../api'
import type { ResolvedLanguage } from '../archival'
import { artistInitials } from '../artist'
import { Modal } from './ui'

export function ArtistAvatar({
  name,
  photoUrl,
  size = 'sm',
  decorative = true,
  onLoadError,
}: {
  name: string
  photoUrl: string
  size?: 'sm' | 'md' | 'lg'
  decorative?: boolean
  onLoadError?: () => void
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const cleanUrl = photoUrl.trim()
  const showImg = Boolean(cleanUrl) && failedUrl !== cleanUrl

  if (!showImg) {
    return (
      <span
        className={`avatar avatar-${size} avatar-fallback`}
        aria-hidden={decorative ? 'true' : undefined}
        aria-label={decorative ? undefined : name}
      >
        {artistInitials(name)}
      </span>
    )
  }

  return (
    <img
      className={`avatar avatar-${size}`}
      src={cleanUrl}
      alt={decorative ? '' : name}
      aria-hidden={decorative ? 'true' : undefined}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        setFailedUrl(cleanUrl)
        onLoadError?.()
      }}
    />
  )
}

export function ArtistProfileModal({
  artist,
  groups,
  resolvedLanguage,
  onClose,
  onEdit,
  onViewMedia,
}: {
  artist: Artist
  groups: string[]
  resolvedLanguage?: ResolvedLanguage
  onClose: () => void
  onEdit?: (artist: Artist) => void
  onViewMedia?: (artistId: number) => void
}) {
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <Modal title="Artist Profile" onClose={onClose}>
      <div className="profile-head">
        <ArtistAvatar
          name={artist.name}
          photoUrl={artist.photoUrl}
          size="lg"
          decorative={false}
          onLoadError={() => setImgFailed(true)}
        />
        <div className="profile-meta">
          <h3>{artist.name}</h3>
          {artist.aliases && (
            <div className="sub-line">
              <strong>Other Names:</strong> {artist.aliases}
            </div>
          )}
          <div className="chips">
            {groups.length > 0 ? (
              groups.map((gl) => (
                <span key={gl} className="badge">{gl}</span>
              ))
            ) : (
              <span className="badge muted-pill">Solo / Independent</span>
            )}
            {resolvedLanguage?.language && (
              <span
                className={resolvedLanguage.inheritedFrom ? 'badge muted-pill mono-path' : 'badge mono-path'}
                title={resolvedLanguage.inheritedFrom ? `Inherited from ${resolvedLanguage.inheritedFrom}` : 'Custom artist language'}
              >
                {resolvedLanguage.language}
                {resolvedLanguage.inheritedFrom ? ` (from ${resolvedLanguage.inheritedFrom})` : ''}
              </span>
            )}
          </div>
          {imgFailed && artist.photoUrl && (
            <span className="hint">Could not load photo from the saved URL.</span>
          )}
        </div>
      </div>

      {artist.notes && (
        <div className="stack-sm">
          <span className="field-label">Notes</span>
          <p className="profile-notes">{artist.notes}</p>
        </div>
      )}

      {artist.photoUrl && (
        <div className="stack-sm">
          <span className="field-label">Photo URL</span>
          <a
            className="mono-path profile-url"
            href={artist.photoUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {artist.photoUrl}
          </a>
        </div>
      )}

      <div className="row between">
        <div className="row">
          {onViewMedia && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                onClose()
                onViewMedia(artist.id)
              }}
            >
              View media
            </button>
          )}
          {onEdit && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                onClose()
                onEdit(artist)
              }}
            >
              Edit Artist
            </button>
          )}
        </div>
        <button type="button" className="btn small primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

export function ArtistPicker({
  artists,
  groupsByArtist,
  excludeIds,
  value,
  placeholder,
  disabled = false,
  required = false,
  creating = false,
  selectOnEnter = true,
  onValueChange,
  onSelect,
  onCreateNew,
}: {
  artists: Artist[]
  groupsByArtist: Map<number, string[]>
  excludeIds?: number[]
  value: string
  placeholder: string
  disabled?: boolean
  required?: boolean
  creating?: boolean
  selectOnEnter?: boolean
  onValueChange: (val: string) => void
  onSelect: (artist: Artist) => void
  onCreateNew?: (name: string) => void
}) {
  const [open, setOpen] = useState(false)

  const excluded = useMemo(() => new Set(excludeIds ?? []), [excludeIds])

  const matches = useMemo(() => {
    const q = value.trim().toLowerCase()
    return artists
      .filter((a) => !excluded.has(a.id))
      .filter((a) => {
        if (!q) return true
        if (a.name.toLowerCase().includes(q) || a.aliases.toLowerCase().includes(q)) return true
        const gs = groupsByArtist.get(a.id) ?? []
        return gs.some((g) => g.toLowerCase().includes(q))
      })
      .slice(0, 10)
  }, [artists, excluded, groupsByArtist, value])

  const trimmed = value.trim()
  const hasSameName = useMemo(() => {
    if (!trimmed) return false
    const lower = trimmed.toLowerCase()
    return artists.some((a) => a.name.toLowerCase() === lower)
  }, [artists, trimmed])

  const showCreate = Boolean(onCreateNew && trimmed)
  const showList = open && (matches.length > 0 || showCreate)

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (selectOnEnter && e.key === 'Enter' && open && trimmed) {
      if (matches.length === 1 && matches[0].name.toLowerCase() === trimmed.toLowerCase()) {
        e.preventDefault()
        onSelect(matches[0])
        setOpen(false)
      } else if (matches.length === 0 && onCreateNew) {
        e.preventDefault()
        onCreateNew(trimmed)
        setOpen(false)
      }
    }
  }

  return (
    <div className="combo">
      <input
        className="input"
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        required={required}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          onValueChange(e.target.value)
          setOpen(true)
        }}
        onKeyDown={handleKeyDown}
      />
      {showList && (
        <div className="combo-list" role="listbox">
          {matches.map((a) => {
            const groups = groupsByArtist.get(a.id) ?? []
            const sub = [a.aliases, a.notes].filter(Boolean).join(' · ')
            return (
              <button
                key={a.id}
                type="button"
                className="combo-item combo-artist"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onSelect(a)
                  setOpen(false)
                }}
              >
                <span className="combo-artist-left">
                  <ArtistAvatar name={a.name} photoUrl={a.photoUrl} size="sm" />
                  <span className="combo-artist-text">
                    <span className="combo-artist-name">{a.name}</span>
                    {sub && <span className="combo-artist-sub">{sub}</span>}
                  </span>
                </span>
                <span className="combo-artist-group">
                  {groups.length > 0 ? groups.join(', ') : 'Solo'}
                </span>
              </button>
            )
          })}
          {showCreate && onCreateNew && (
            <button
              type="button"
              className="combo-item create"
              disabled={creating}
              onMouseDown={(e) => {
                e.preventDefault()
                onCreateNew(trimmed)
                setOpen(false)
              }}
            >
              {hasSameName
                ? `+ Create another artist "${trimmed}"`
                : `+ Create new artist "${trimmed}"`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
