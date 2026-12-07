import { afterEach, describe, expect, test, vi } from 'vitest'

import { buildMediaQuery, ConflictError, getSession, UnauthorizedError } from './api'

afterEach(() => vi.restoreAllMocks())

describe('api client', () => {
  test('buildMediaQuery serializes active filters', () => {
    expect(buildMediaQuery({})).toBe('/api/media')
    expect(buildMediaQuery({
      q: 'twice',
      driveId: '2',
      duplicatesOnly: true,
      sortBy: 'date',
      order: 'desc',
    })).toBe('/api/media?q=twice&driveId=2&duplicatesOnly=true&sortBy=date&order=desc')
  })

  test('maps 401 to UnauthorizedError and 409 to ConflictError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Login required.' }), { status: 401 }),
    ))
    await expect(getSession()).rejects.toBeInstanceOf(UnauthorizedError)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Already exists' }), { status: 409 }),
    ))
    await expect(getSession()).rejects.toBeInstanceOf(ConflictError)
  })
})
