import { afterEach, describe, expect, test, vi } from 'vitest'

import { buildMediaQuery, ConflictError, getAppearance, getSession, saveAppearance, UnauthorizedError } from './api'

afterEach(() => vi.restoreAllMocks())

describe('api client', () => {
  test('buildMediaQuery serializes active filters', () => {
    expect(buildMediaQuery({})).toBe('/api/media')
    expect(buildMediaQuery({
      q: 'twice',
      driveId: '2',
      language: 'KOR',
      duplicatesOnly: true,
      sortBy: 'date',
      order: 'desc',
    })).toBe('/api/media?q=twice&driveId=2&language=kor&duplicatesOnly=true&sortBy=date&order=desc')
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

  test('gets and saves appearance via /api/appearance', async () => {
    const payload = { mode: 'dark' as const, color: '#2563eb', icon: null }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAppearance()).toEqual(payload)
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/appearance', expect.any(Object))

    expect(await saveAppearance(payload)).toEqual(payload)
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/appearance', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify(payload),
    }))
  })
})
