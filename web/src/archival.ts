import type { Artist, Bootstrap, Drive, Group, MediaType, NamedRef } from './api'

export const DEFAULT_LANGUAGE = 'int'
export const COMMON_LANGUAGES = [DEFAULT_LANGUAGE, 'eng', 'kor', 'jpn', 'zho', 'spa', 'tgl'] as const

/** Normalize an optional 3-letter language code (empty defaults to "int"), or null if invalid. */
export function normalizeLanguage(raw: string): string | null {
  const s = raw.trim().toLowerCase()
  if (s === '') return DEFAULT_LANGUAGE
  return /^[a-z]{3}$/.test(s) ? s : null
}

/** Normalize an optional 3-letter language code (empty remains ""), or null if invalid. */
export function normalizeOptionalLanguage(raw: string): string | null {
  const s = raw.trim().toLowerCase()
  if (s === '') return ''
  return /^[a-z]{3}$/.test(s) ? s : null
}

/** Builds a deduplicated list of suggested 3-letter language codes from common and catalog values. */
export function buildLanguageOptions(bootstrap: Pick<Bootstrap, 'languages' | 'groups' | 'artists'>): string[] {
  const set = new Set<string>(COMMON_LANGUAGES)
  for (const code of bootstrap.languages) {
    if (code) set.add(code)
  }
  for (const g of bootstrap.groups) {
    if (g.language) set.add(g.language)
  }
  for (const a of bootstrap.artists) {
    if (a.language) set.add(a.language)
  }
  return [...set]
}

/** Parse YYYY, YYMMDD, or YYYY-MM-DD into canonical "" | "YYYY" | "YYYY-MM-DD", or null if invalid. */
export function parseFlexibleDate(raw: string): string | null {
  const s = raw.trim()
  if (s === '') return ''
  if (/^\d{4}$/.test(s)) {
    const y = Number(s)
    return y >= 1900 && y <= 2100 ? s : null
  }
  if (/^\d{6}$/.test(s)) {
    const yy = Number(s.slice(0, 2))
    const mm = Number(s.slice(2, 4))
    const dd = Number(s.slice(4, 6))
    const year = yy >= 50 ? 1900 + yy : 2000 + yy
    if (!validCalendarDate(year, mm, dd)) return null
    return `${String(year).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const year = Number(s.slice(0, 4))
    const mm = Number(s.slice(5, 7))
    const dd = Number(s.slice(8, 10))
    if (year < 1900 || year > 2100 || !validCalendarDate(year, mm, dd)) return null
    return s
  }
  return null
}

/**
 * Extracts normalized date ("YYYY-MM-DD" or "") and year (number | null) from
 * raw form inputs, including unblurred YYMMDD or YYYY values in mediaDate.
 */
export function resolveMediaDateScope(
  mediaDate: string,
  yearStr: string,
): { date: string; year: number | null; label: string } {
  const parsed = parseFlexibleDate(mediaDate)
  const rawYear = Number(yearStr.trim())
  const validYear = Number.isInteger(rawYear) && rawYear >= 1900 && rawYear <= 2100 ? rawYear : null

  let date = ''
  let year = validYear
  if (parsed && parsed.length === 10) {
    date = parsed
    if (year === null) year = Number(parsed.slice(0, 4))
  } else if (parsed && parsed.length === 4) {
    if (year === null) year = Number(parsed)
  }

  return { date, year, label: date || (year !== null ? String(year) : 'active lineup') }
}

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day
}

/** Detect a valid 6-digit YYMMDD date token in a filename or folder title. */
export function detectDateFromTitle(title: string): { date: string; year: number } | null {
  const re = /(?:^|[^\d])(\d{6})(?=$|[^\d])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(title)) !== null) {
    const tok = m[1]
    const yy = Number(tok.slice(0, 2))
    const mm = Number(tok.slice(2, 4))
    const dd = Number(tok.slice(4, 6))
    const year = yy >= 50 ? 1900 + yy : 2000 + yy
    if (validCalendarDate(year, mm, dd)) {
      return {
        date: `${String(year).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
        year,
      }
    }
  }
  return null
}

/** Pick the default drive ID: the explicit default drive, or the sole configured drive. */
export function defaultDriveId(drives: Drive[]): number | null {
  const explicit = drives.find((d) => d.isDefault)
  if (explicit) return explicit.id
  if (drives.length === 1) return drives[0].id
  return null
}

/** Pick the default media type ID: the explicit default type, falling back to the first configured type. */
export function defaultMediaTypeId(mediaTypes: MediaType[]): number {
  const explicit = mediaTypes.find((mt) => mt.isDefault)
  if (explicit) return explicit.id
  return mediaTypes[0]?.id ?? 0
}

/**
 * Computes the next media type ID order after dragging draggedId onto targetId.
 * Returns null if the move is a no-op (same slot or attempting to move a pinned default type).
 * When a default media type is pinned at index 0, drops onto index 0 land right below it at index 1.
 */
export function reorderMediaTypeIds(
  mediaTypes: Pick<MediaType, 'id' | 'isDefault'>[],
  draggedId: number,
  targetId: number,
): number[] | null {
  if (draggedId === targetId) return null
  const fromIdx = mediaTypes.findIndex((mt) => mt.id === draggedId)
  let toIdx = mediaTypes.findIndex((mt) => mt.id === targetId)
  if (fromIdx < 0 || toIdx < 0) return null
  if (mediaTypes[fromIdx].isDefault) return null
  if (toIdx === 0 && mediaTypes[0]?.isDefault) {
    toIdx = 1
  }
  if (fromIdx === toIdx) return null
  const next = mediaTypes.map((mt) => mt.id)
  const [moved] = next.splice(fromIdx, 1)
  next.splice(toIdx, 0, moved)
  return next
}

/**
 * Keeps the current media type's slug present in tags when switching media types,
 * swapping out the previous media type slug while preserving all other user tags.
 */
export function syncMediaTypeTag(tags: string[], prevSlug: string | null, nextSlug: string): string[] {
  const prev = prevSlug?.trim().toLowerCase() ?? ''
  const next = nextSlug.trim().toLowerCase()
  const filtered = prev && prev !== next ? tags.filter((t) => t !== prev) : [...tags]
  if (next && !filtered.includes(next)) {
    return [next, ...filtered]
  }
  return filtered
}

function dateBounds(canonical: string): [string, string] {
  if (!canonical) return ['', '']
  if (canonical.length === 4) return [`${canonical}-01-01`, `${canonical}-12-31`]
  return [canonical, canonical]
}

/** Reports whether a membership period overlaps a media date or year. */
export function membershipActiveFor(
  startDate: string,
  endDate: string,
  mediaDate: string,
  year: number | null,
): boolean {
  if (!mediaDate && year === null) {
    return endDate === ''
  }
  const [tMin, tMax] = mediaDate ? dateBounds(mediaDate) : dateBounds(String(year).padStart(4, '0'))
  const [mMin] = dateBounds(startDate)
  const [, mMax] = dateBounds(endDate)
  if (mMin && mMin > tMax) return false
  if (mMax && tMin > mMax) return false
  return true
}

/** Resolves a member's effective start/end dates, falling back to the group's debut/disband dates when blank. */
export function effectiveMembershipRange(
  m: { startDate: string; endDate: string },
  g: { debutDate: string; disbandDate: string },
): { startDate: string; endDate: string } {
  return {
    startDate: m.startDate || g.debutDate,
    endDate: m.endDate || g.disbandDate,
  }
}

export type ResolvedLanguage = {
  language: string
  inheritedFrom: string | null
}

/**
 * Resolves an artist's effective language: uses the artist's own language when set,
 * otherwise inherits from their group(s) when unambiguous (preferring active memberships
 * if historical and active groups have different languages).
 */
export function resolveArtistLanguage(
  artist: Pick<Artist, 'id' | 'language'>,
  groups: Group[],
): ResolvedLanguage {
  const own = artist.language.trim().toLowerCase()
  if (own) {
    return { language: own, inheritedFrom: null }
  }
  const matched: { name: string; language: string; active: boolean }[] = []
  for (const g of groups) {
    const lang = g.language.trim().toLowerCase()
    if (!lang) continue
    const stints = g.memberships.filter((m) => m.artistId === artist.id)
    if (stints.length === 0) continue
    const active = stints.some((m) => effectiveMembershipRange(m, g).endDate === '')
    matched.push({ name: g.name, language: lang, active })
  }
  if (matched.length === 0) {
    return { language: '', inheritedFrom: null }
  }
  const unique = [...new Set(matched.map((x) => x.language))]
  if (unique.length === 1) {
    return { language: unique[0], inheritedFrom: matched.map((x) => x.name).join(', ') }
  }
  const activeMatched = matched.filter((x) => x.active)
  const activeUnique = [...new Set(activeMatched.map((x) => x.language))]
  if (activeUnique.length === 1) {
    return { language: activeUnique[0], inheritedFrom: activeMatched.map((x) => x.name).join(', ') }
  }
  return { language: '', inheritedFrom: null }
}

/**
 * Infers a default language for a new media entry from its selected groups (preferred)
 * or selected artists (when no groups are selected). Returns "" when unset or mixed.
 */
export function inferMediaLanguage(args: {
  allGroups: Group[]
  selectedGroups: Group[]
  primaryGroupId: number | null
  selectedArtists: Pick<Artist, 'id' | 'language'>[]
}): string {
  const { allGroups, selectedGroups, primaryGroupId, selectedArtists } = args
  if (selectedGroups.length > 0) {
    if (primaryGroupId !== null) {
      const pg = selectedGroups.find((g) => g.id === primaryGroupId)
      const pgLang = pg?.language.trim().toLowerCase()
      if (pgLang) return pgLang
    }
    const groupLangs = [...new Set(selectedGroups.map((g) => g.language.trim().toLowerCase()).filter(Boolean))]
    return groupLangs.length === 1 ? groupLangs[0] : ''
  }
  if (selectedArtists.length > 0) {
    const artistLangs = [
      ...new Set(selectedArtists.map((a) => resolveArtistLanguage(a, allGroups).language).filter(Boolean)),
    ]
    return artistLangs.length === 1 ? artistLangs[0] : ''
  }
  return ''
}

/**
 * Returns deduplicated artist IDs active for the selected groups at mediaDate / year.
 * When no date/year is provided and a group has no open-ended memberships (disbanded),
 * falls back to all members of that group.
 */
export function activeMembersForGroups(
  allGroups: Group[],
  groupIds: number[],
  mediaDate: string,
  year: number | null,
): number[] {
  const seen = new Set<number>()
  const out: number[] = []
  for (const gid of groupIds) {
    const g = allGroups.find((x) => x.id === gid)
    if (!g) continue
    let matched = g.memberships.filter((m) => {
      const eff = effectiveMembershipRange(m, g)
      return membershipActiveFor(eff.startDate, eff.endDate, mediaDate, year)
    })
    if (matched.length === 0 && !mediaDate && year === null) {
      matched = g.memberships
    }
    for (const m of matched) {
      if (!seen.has(m.artistId)) {
        seen.add(m.artistId)
        out.push(m.artistId)
      }
    }
  }
  return out
}

/** Normalize path slashes and ensure a trailing slash when non-empty (preserving URL schemes like s3://). */
export function cleanPath(p: string): string {
  let s = p.trim().replaceAll('\\', '/')
  if (!s) return ''
  let scheme = ''
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/.exec(s)
  if (schemeMatch) {
    scheme = schemeMatch[1]
    s = s.slice(scheme.length)
  }
  const leading = !scheme && s.startsWith('/')
  const parts = s.split('/').map((x) => x.trim()).filter(Boolean)
  if (parts.length === 0) {
    if (scheme) return scheme
    return leading ? '/' : ''
  }
  const out = `${scheme || (leading ? '/' : '')}${parts.join('/')}`
  return out.endsWith('/') ? out : `${out}/`
}

export function suggestPath(args: {
  mediaType?: MediaType
  isFolder?: boolean
  drive?: Drive
  groups: Group[]
  primaryGroupId: number | null
  artists: NamedRef[]
  mediaDate?: string
  year: number | null
  language?: string
}): string {
  const { mediaType, isFolder, drive, groups, primaryGroupId, artists, mediaDate, year, language } = args
  if (!mediaType) return ''
  const driveSeg = drive ? (drive.rootPath.trim() || drive.name).replaceAll('\\', '/') : ''
  let groupSeg = ''
  if (primaryGroupId !== null) {
    const pg = groups.find((g) => g.id === primaryGroupId)
    if (pg) groupSeg = pg.pathName.trim() || pg.name
  } else if (groups.length === 1) {
    groupSeg = groups[0].pathName.trim() || groups[0].name
  } else if (groups.length > 1) {
    groupSeg = 'various'
  }
  const artistSeg = artists[0]?.name ?? ''
  const groupOrArtist = groupSeg || artistSeg
  const langSeg = language?.trim().toLowerCase() || DEFAULT_LANGUAGE
  const yearStr = year !== null && year > 0 ? String(year) : ''
  const cleanDate = mediaDate?.trim() ?? ''
  const dateSeg = cleanDate || yearStr
  const yymmddSeg = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate)
    ? `${cleanDate.slice(2, 4)}${cleanDate.slice(5, 7)}${cleanDate.slice(8, 10)}`
    : ''
  const rawTmpl = isFolder && mediaType.folderPathTemplate.trim()
    ? mediaType.folderPathTemplate
    : mediaType.pathTemplate
  const tmpl = rawTmpl.trim()
  const wantLeading = tmpl.startsWith('/') || (tmpl.startsWith('{drive}') && driveSeg.startsWith('/'))
  const replaced = tmpl
    .replaceAll('{drive}', driveSeg)
    .replaceAll('{media_type}', mediaType.slug)
    .replaceAll('{language}', langSeg)
    .replaceAll('{group}', groupSeg)
    .replaceAll('{group_or_artist}', groupOrArtist)
    .replaceAll('{artist}', artistSeg)
    .replaceAll('{year}', yearStr)
    .replaceAll('{date}', dateSeg)
    .replaceAll('{yymmdd}', yymmddSeg)
  const cleaned = cleanPath(replaced)
  return wantLeading ? cleaned : cleaned.replace(/^\/+/, '')
}

/** Display helper for a membership period. */
export function formatRange(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return 'All years'
  if (startDate && !endDate) return `${startDate} – present`
  if (!startDate && endDate) return `until ${endDate}`
  return `${startDate} – ${endDate}`
}
