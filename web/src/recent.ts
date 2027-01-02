import type { MediaType, SortBy, SortOrder } from './api'

export const RECENT_STORAGE_KEY = 'reindex.recent.v1'
export const CATALOG_SORT_STORAGE_KEY = 'reindex.catalogSort.v1'

export type CatalogSort = {
  sortBy: SortBy
  order: SortOrder
}

const VALID_SORT_BY = new Set<SortBy>(['', 'title', 'date', 'path'])
const VALID_SORT_ORDER = new Set<SortOrder>(['asc', 'desc'])

export function defaultCatalogSort(): CatalogSort {
  return { sortBy: '', order: 'asc' }
}

export function loadCatalogSort(): CatalogSort {
  try {
    const raw = window.localStorage.getItem(CATALOG_SORT_STORAGE_KEY)
    if (!raw) return defaultCatalogSort()
    const parsed = JSON.parse(raw) as { sortBy?: unknown; order?: unknown }
    const sortBy = typeof parsed.sortBy === 'string' && VALID_SORT_BY.has(parsed.sortBy as SortBy)
      ? (parsed.sortBy as SortBy)
      : ''
    const order = typeof parsed.order === 'string' && VALID_SORT_ORDER.has(parsed.order as SortOrder)
      ? (parsed.order as SortOrder)
      : 'asc'
    return { sortBy, order }
  } catch {
    return defaultCatalogSort()
  }
}

export function saveCatalogSort(sort: CatalogSort): void {
  try {
    window.localStorage.setItem(CATALOG_SORT_STORAGE_KEY, JSON.stringify(sort))
  } catch {
    /* ignore storage failures */
  }
}

/**
 * Cycles column sort: 1st click picks column default (desc for date, asc for title/path),
 * 2nd click flips direction, 3rd click clears back to default (newest added).
 */
export function nextCatalogSort(cur: CatalogSort, col: Exclude<SortBy, ''>): CatalogSort {
  const firstOrder: SortOrder = col === 'date' ? 'desc' : 'asc'
  const secondOrder: SortOrder = firstOrder === 'asc' ? 'desc' : 'asc'
  if (cur.sortBy !== col) return { sortBy: col, order: firstOrder }
  if (cur.order === firstOrder) return { sortBy: col, order: secondOrder }
  return defaultCatalogSort()
}

const MAX_RECENT_MEDIA_TYPES = 20
const MAX_RECENT_GROUPS = 20
const MAX_RECENT_ARTISTS = 30
const MAX_RECENT_LANGUAGES = 15

export type RecentCache = {
  mediaTypes: number[]
  groups: number[]
  artists: number[]
  languages: string[]
}

export function emptyRecentCache(): RecentCache {
  return { mediaTypes: [], groups: [], artists: [], languages: [] }
}

function sanitizePositiveIds(raw: unknown, max: number): number[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: number[] = []
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) continue
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= max) break
  }
  return out
}

function sanitizeCodes(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim().toLowerCase()
    if (!/^[a-z]{3}$/.test(clean) || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= max) break
  }
  return out
}

export function loadRecentCache(): RecentCache {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY)
    if (!raw) return emptyRecentCache()
    const parsed = JSON.parse(raw) as Partial<RecentCache>
    return {
      mediaTypes: sanitizePositiveIds(parsed.mediaTypes, MAX_RECENT_MEDIA_TYPES),
      groups: sanitizePositiveIds(parsed.groups, MAX_RECENT_GROUPS),
      artists: sanitizePositiveIds(parsed.artists, MAX_RECENT_ARTISTS),
      languages: sanitizeCodes(parsed.languages, MAX_RECENT_LANGUAGES),
    }
  } catch {
    return emptyRecentCache()
  }
}

export function saveRecentCache(cache: RecentCache): void {
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(cache))
  } catch {
    /* ignore storage failures (private mode / quota) */
  }
}

function prependUnique<T>(list: T[], incoming: T[], max: number): T[] {
  const out: T[] = []
  const seen = new Set<T>()
  for (const item of incoming) {
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= max) return out
  }
  for (const item of list) {
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= max) return out
  }
  return out
}

export function recordRecentMediaType(id: number): RecentCache {
  const cur = loadRecentCache()
  if (!Number.isInteger(id) || id <= 0) return cur
  const next: RecentCache = {
    ...cur,
    mediaTypes: prependUnique(cur.mediaTypes, [id], MAX_RECENT_MEDIA_TYPES),
  }
  saveRecentCache(next)
  return next
}

export function clearRecentMediaTypes(): RecentCache {
  const cur = loadRecentCache()
  const next: RecentCache = { ...cur, mediaTypes: [] }
  saveRecentCache(next)
  return next
}

export function recordRecentGroups(ids: number[]): RecentCache {
  const cur = loadRecentCache()
  const valid = ids.filter((id) => Number.isInteger(id) && id > 0)
  if (valid.length === 0) return cur
  const next: RecentCache = {
    ...cur,
    groups: prependUnique(cur.groups, valid, MAX_RECENT_GROUPS),
  }
  saveRecentCache(next)
  return next
}

export function recordRecentArtists(ids: number[]): RecentCache {
  const cur = loadRecentCache()
  const valid = ids.filter((id) => Number.isInteger(id) && id > 0)
  if (valid.length === 0) return cur
  const next: RecentCache = {
    ...cur,
    artists: prependUnique(cur.artists, valid, MAX_RECENT_ARTISTS),
  }
  saveRecentCache(next)
  return next
}

export function recordRecentLanguage(code: string): RecentCache {
  const cur = loadRecentCache()
  const clean = code.trim().toLowerCase()
  if (!/^[a-z]{3}$/.test(clean)) return cur
  const next: RecentCache = {
    ...cur,
    languages: prependUnique(cur.languages, [clean], MAX_RECENT_LANGUAGES),
  }
  saveRecentCache(next)
  return next
}

/**
 * Orders media types with the pinned Default first (if any), followed by recently
 * selected types (most recent first), followed by the remaining types in their
 * configured Settings order.
 */
export function orderMediaTypesWithRecent(
  mediaTypes: MediaType[],
  recentIds: number[],
): MediaType[] {
  if (mediaTypes.length <= 1 || recentIds.length === 0) return mediaTypes
  const byId = new Map(mediaTypes.map((mt) => [mt.id, mt]))
  const placed = new Set<number>()
  const out: MediaType[] = []

  const def = mediaTypes.find((mt) => mt.isDefault)
  if (def) {
    out.push(def)
    placed.add(def.id)
  }
  for (const id of recentIds) {
    if (placed.has(id)) continue
    const mt = byId.get(id)
    if (mt) {
      out.push(mt)
      placed.add(mt.id)
    }
  }
  for (const mt of mediaTypes) {
    if (!placed.has(mt.id)) {
      out.push(mt)
    }
  }
  return out
}

/** Orders items by recent IDs (most recent first), keeping remaining items in their existing order. */
export function orderByRecentIds<T extends { id: number }>(
  items: T[],
  recentIds: number[],
): T[] {
  if (items.length <= 1 || recentIds.length === 0) return items
  const byId = new Map(items.map((item) => [item.id, item]))
  const placed = new Set<number>()
  const out: T[] = []
  for (const id of recentIds) {
    if (placed.has(id)) continue
    const item = byId.get(id)
    if (item) {
      out.push(item)
      placed.add(item.id)
    }
  }
  for (const item of items) {
    if (!placed.has(item.id)) {
      out.push(item)
    }
  }
  return out
}

/** Orders string codes by recency (most recent first), keeping remaining codes in their existing order. */
export function orderByRecentStrings(items: string[], recent: string[]): string[] {
  if (items.length <= 1 || recent.length === 0) return items
  const available = new Set(items)
  const placed = new Set<string>()
  const out: string[] = []
  for (const code of recent) {
    if (!available.has(code) || placed.has(code)) continue
    out.push(code)
    placed.add(code)
  }
  for (const code of items) {
    if (!placed.has(code)) {
      out.push(code)
    }
  }
  return out
}
