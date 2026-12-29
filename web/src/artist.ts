import type { Artist, Group } from './api'
import { effectiveMembershipRange, formatRange } from './archival'

const ALLOWED_PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/** Returns 1–2 uppercase initials for an artist avatar fallback. */
export function artistInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase()
  }
  const first = Array.from(parts[0])[0] ?? ''
  const last = Array.from(parts[parts.length - 1])[0] ?? ''
  return (first + last).toUpperCase()
}

/** Validates an optional artist photo URL; returns an error string or null if valid. */
export function validatePhotoUrl(raw: string): string | null {
  const cleaned = raw.trim()
  if (!cleaned) return null
  if (cleaned.length > 2000) return 'Photo URL is too long (max 2000 characters).'
  if (/\s/.test(cleaned)) return 'Photo URL cannot contain spaces.'
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    return 'Photo URL must be a valid http(s) link to a .jpg, .jpeg, .png, or .webp image.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Photo URL must start with https:// or http://.'
  }
  const dot = parsed.pathname.lastIndexOf('.')
  const ext = dot >= 0 ? parsed.pathname.slice(dot).toLowerCase() : ''
  if (!ALLOWED_PHOTO_EXTS.has(ext)) {
    return 'Photo URL must end in .jpg, .jpeg, .png, or .webp.'
  }
  return null
}

/** Maps artistId -> distinct group labels (optionally including membership date ranges). */
export function buildGroupsByArtist(groups: Group[], includeDates = false): Map<number, string[]> {
  const map = new Map<number, string[]>()
  for (const g of groups) {
    for (const m of g.memberships) {
      const list = map.get(m.artistId) ?? []
      const eff = effectiveMembershipRange(m, g)
      const label = includeDates && (eff.startDate || eff.endDate)
        ? `${g.name} (${formatRange(eff.startDate, eff.endDate)})`
        : g.name
      if (!list.includes(label)) list.push(label)
      map.set(m.artistId, list)
    }
  }
  return map
}

/** Returns lowercased artist names that appear more than once in the catalog. */
export function findDuplicateArtistNames(artists: Artist[]): Set<string> {
  const counts = new Map<string, number>()
  for (const a of artists) {
    const key = a.name.trim().toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const dups = new Set<string>()
  for (const [key, count] of counts) {
    if (count > 1) dups.add(key)
  }
  return dups
}

/** Builds a compact disambiguating label for an artist (groups, else notes/aliases, else #id). */
export function artistDisambiguator(artist: Artist, groupsByArtist: Map<number, string[]>): string {
  const groups = groupsByArtist.get(artist.id) ?? []
  if (groups.length > 0) return groups.join(', ')
  if (artist.notes.trim()) {
    const note = artist.notes.trim()
    return note.length > 32 ? `${note.slice(0, 31)}…` : note
  }
  if (artist.aliases.trim()) return artist.aliases.trim()
  return `#${artist.id}`
}

/** Formats an artist label for plain text dropdowns/chips, appending context when names collide. */
export function artistOptionLabel(
  artist: Artist,
  groupsByArtist: Map<number, string[]>,
  dupNames: Set<string>,
): string {
  if (!dupNames.has(artist.name.trim().toLowerCase())) return artist.name
  return `${artist.name} (${artistDisambiguator(artist, groupsByArtist)})`
}
