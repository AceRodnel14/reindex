import type { ThemeMode } from './theme'

export type Session = { login_required: boolean; authenticated: boolean; version?: string }

export type AppearanceData = {
  mode: ThemeMode
  color: string | null
  icon: string | null
}

export type Drive = {
  id: number
  name: string
  rootPath: string
  notes: string
  isDefault: boolean
  createdAt: string
}

export type DriveInput = { name: string; rootPath: string; notes: string; isDefault?: boolean }

export type MediaType = {
  id: number
  slug: string
  label: string
  pathTemplate: string
  folderPathTemplate: string
  sortOrder: number
  isDefault: boolean
  createdAt: string
}

export type MediaTypeInput = {
  slug: string
  label: string
  pathTemplate: string
  folderPathTemplate: string
  sortOrder: number
  isDefault?: boolean
}

export type Artist = {
  id: number
  name: string
  aliases: string
  photoUrl: string
  language: string
  notes: string
  createdAt: string
}

export type ArtistInput = { name: string; aliases: string; photoUrl: string; language: string; notes: string }

export type Membership = {
  id: number
  groupId: number
  artistId: number
  artistName: string
  startDate: string
  endDate: string
  notes: string
  createdAt: string
}

export type MembershipInput = { artistId: number; startDate: string; endDate: string; notes: string }

export type Group = {
  id: number
  name: string
  pathName: string
  aliases: string
  debutDate: string
  disbandDate: string
  language: string
  notes: string
  memberships: Membership[]
  createdAt: string
}

export type GroupInput = {
  name: string
  pathName: string
  aliases: string
  debutDate: string
  disbandDate: string
  language: string
  notes: string
}

export type NamedRef = { id: number; name: string }

export type Media = {
  id: number
  title: string
  isFolder: boolean
  mediaTypeId: number
  mediaTypeSlug: string
  mediaTypeLabel: string
  driveId: number | null
  driveName: string
  primaryGroupId: number | null
  mediaDate: string
  year: number | null
  endYear: number | null
  language: string
  path: string
  suggestedPath: string
  pathDiffers: boolean
  duplicateCount: number
  groups: NamedRef[]
  artists: NamedRef[]
  tags: string[]
  notes: string
  createdAt: string
  updatedAt: string
}

export type MediaDuplicate = {
  id: number
  title: string
  driveName: string
  mediaTypeLabel: string
  mediaDate: string
  year: number | null
  path: string
}

export type MediaInput = {
  title: string
  isFolder: boolean
  mediaTypeId: number
  driveId: number | null
  primaryGroupId: number | null
  mediaDate: string
  year: number | null
  endYear: number | null
  language: string
  path: string
  groupIds: number[]
  artistIds: number[]
  tags: string[]
  notes: string
}

export type Bootstrap = {
  drives: Drive[]
  mediaTypes: MediaType[]
  groups: Group[]
  artists: Artist[]
  tags: string[]
  languages: string[]
}

export type SortBy = '' | 'title' | 'date' | 'path'
export type SortOrder = 'asc' | 'desc'

export type MediaFilter = {
  q?: string
  driveId?: string
  mediaTypeId?: string
  groupId?: string
  artistId?: string
  tag?: string
  language?: string
  year?: string
  duplicatesOnly?: boolean
  pathDiffers?: boolean
  sortBy?: SortBy
  order?: SortOrder
}

export class UnauthorizedError extends Error {
  constructor(message = 'Login required') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConflictError'
  }
}

export type ImportMode = 'merge' | 'replace'

export type ImportCounts = { imported: number; skipped: number; invalid?: number }

export type ImportResult = {
  sourceVersion: number
  migratedTo: number
  mode: ImportMode
  drives: ImportCounts
  mediaTypes: ImportCounts
  groups: ImportCounts
  artists: ImportCounts
  memberships: ImportCounts
  media: ImportCounts
}

export const EXPORT_CSV_URL = '/api/export.csv'
export const EXPORT_JSON_URL = '/api/export.json'

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const data = (await res.json()) as { error?: string }
      if (data.error) msg = data.error
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 401) throw new UnauthorizedError(msg)
    if (res.status === 409) throw new ConflictError(msg)
    throw new Error(msg)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const getSession = () => req<Session>('/api/session')
export const login = (password: string) =>
  req<void>('/api/login', { method: 'POST', body: JSON.stringify({ password }) })
export const logout = () => req<void>('/api/logout', { method: 'POST' })

export const getAppearance = () => req<AppearanceData>('/api/appearance')
export const saveAppearance = (a: AppearanceData) =>
  req<AppearanceData>('/api/appearance', { method: 'PUT', body: JSON.stringify(a) })

export const getBootstrap = () => req<Bootstrap>('/api/bootstrap')

export const createDrive = (input: DriveInput) =>
  req<Drive>('/api/drives', { method: 'POST', body: JSON.stringify(input) })
export const updateDrive = (id: number, input: DriveInput) =>
  req<Drive>(`/api/drives/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteDrive = (id: number) =>
  req<void>(`/api/drives/${id}`, { method: 'DELETE' })

export const createMediaType = (input: MediaTypeInput) =>
  req<MediaType>('/api/media-types', { method: 'POST', body: JSON.stringify(input) })
export const updateMediaType = (id: number, input: MediaTypeInput) =>
  req<MediaType>(`/api/media-types/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const reorderMediaTypes = (ids: number[]) =>
  req<MediaType[]>('/api/media-types-order', { method: 'PUT', body: JSON.stringify({ ids }) })
export const deleteMediaType = (id: number) =>
  req<void>(`/api/media-types/${id}`, { method: 'DELETE' })

export const createGroup = (input: GroupInput) =>
  req<Group>('/api/groups', { method: 'POST', body: JSON.stringify(input) })
export const updateGroup = (id: number, input: GroupInput) =>
  req<Group>(`/api/groups/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteGroup = (id: number) =>
  req<void>(`/api/groups/${id}`, { method: 'DELETE' })

export const addMembership = (groupId: number, input: MembershipInput) =>
  req<Membership>(`/api/groups/${groupId}/memberships`, { method: 'POST', body: JSON.stringify(input) })
export const updateMembership = (id: number, input: MembershipInput) =>
  req<Membership>(`/api/memberships/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteMembership = (id: number) =>
  req<void>(`/api/memberships/${id}`, { method: 'DELETE' })

export const createArtist = (input: ArtistInput) =>
  req<Artist>('/api/artists', { method: 'POST', body: JSON.stringify(input) })
export const updateArtist = (id: number, input: ArtistInput) =>
  req<Artist>(`/api/artists/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteArtist = (id: number) =>
  req<void>(`/api/artists/${id}`, { method: 'DELETE' })

export function buildMediaQuery(f: MediaFilter): string {
  const sp = new URLSearchParams()
  if (f.q?.trim()) sp.set('q', f.q.trim())
  if (f.driveId) sp.set('driveId', f.driveId)
  if (f.mediaTypeId) sp.set('mediaTypeId', f.mediaTypeId)
  if (f.groupId) sp.set('groupId', f.groupId)
  if (f.artistId) sp.set('artistId', f.artistId)
  if (f.tag) sp.set('tag', f.tag)
  if (f.language?.trim()) sp.set('language', f.language.trim().toLowerCase())
  if (f.year?.trim()) sp.set('year', f.year.trim())
  if (f.duplicatesOnly) sp.set('duplicatesOnly', 'true')
  if (f.pathDiffers) sp.set('pathDiffers', 'true')
  if (f.sortBy) sp.set('sortBy', f.sortBy)
  if (f.sortBy && f.order) sp.set('order', f.order)
  const qs = sp.toString()
  return qs ? `/api/media?${qs}` : '/api/media'
}

export const listMedia = (filter: MediaFilter = {}) => req<Media[]>(buildMediaQuery(filter))
export const findDuplicates = (title: string, excludeId?: number) => {
  const sp = new URLSearchParams({ title })
  if (excludeId) sp.set('excludeId', String(excludeId))
  return req<MediaDuplicate[]>(`/api/duplicates?${sp.toString()}`)
}
export const createMedia = (input: MediaInput) =>
  req<Media>('/api/media', { method: 'POST', body: JSON.stringify(input) })
export const updateMedia = (id: number, input: MediaInput) =>
  req<Media>(`/api/media/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteMedia = (id: number) =>
  req<void>(`/api/media/${id}`, { method: 'DELETE' })

export async function importBackupJson(file: File, mode: ImportMode): Promise<ImportResult> {
  const text = await file.text()
  return req<ImportResult>(`/api/import.json?mode=${mode}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: text,
  })
}
