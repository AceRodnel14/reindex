import { describe, expect, it } from 'vitest'

import type { Artist, Group } from './api'
import {
  artistDisambiguator,
  artistInitials,
  artistOptionLabel,
  buildGroupsByArtist,
  findDuplicateArtistNames,
  validatePhotoUrl,
} from './artist'

const mkArtist = (id: number, name: string, aliases = '', notes = '', photoUrl = '', language = ''): Artist => ({
  id,
  name,
  aliases,
  notes,
  photoUrl,
  language,
  createdAt: '2026-01-01T00:00:00Z',
})

describe('artistInitials', () => {
  it('derives initials for multi-word, single-word, and empty names', () => {
    expect(artistInitials('An Yujin')).toBe('AY')
    expect(artistInitials('Ko Yoon-Jung')).toBe('KY')
    expect(artistInitials('IU')).toBe('IU')
    expect(artistInitials('   ')).toBe('?')
  })
})

describe('validatePhotoUrl', () => {
  it('accepts empty and valid jpg/jpeg/png/webp http(s) URLs', () => {
    expect(validatePhotoUrl('')).toBeNull()
    expect(validatePhotoUrl('https://kprofiles.com/wp-content/uploads/2021/11/YUJIN-2.jpg')).toBeNull()
    expect(validatePhotoUrl('https://asianwiki.com/images/f/fd/Ko_Yoon-Jung-P1.jpg')).toBeNull()
    expect(validatePhotoUrl('https://i.mydramalist.com/VXx6Ex_5c.jpg')).toBeNull()
    expect(validatePhotoUrl('https://example.com/photo.WEBP?size=sm')).toBeNull()
    expect(validatePhotoUrl('http://192.0.2.10/pic.png')).toBeNull()
  })

  it('rejects non-http schemes and unsupported extensions', () => {
    expect(validatePhotoUrl('javascript:alert(1).jpg')).not.toBeNull()
    expect(validatePhotoUrl('data:image/png;base64,AAAA.png')).not.toBeNull()
    expect(validatePhotoUrl('https://example.com/file.svg')).not.toBeNull()
    expect(validatePhotoUrl('https://example.com/no-extension')).not.toBeNull()
    expect(validatePhotoUrl('https://example.com/has space.jpg')).not.toBeNull()
  })
})

describe('duplicate artist name disambiguation', () => {
  const a1 = mkArtist(1, 'An Yujin', 'YUJIN', 'Leader')
  const a2 = mkArtist(2, 'An Yujin', 'YUJIN', 'Actress')
  const a3 = mkArtist(3, 'IU', 'Lee Ji-eun')
  const groups: Group[] = [
    {
      id: 10,
      name: 'IVE',
      pathName: '',
      aliases: '',
      debutDate: '2021-12-01',
      disbandDate: '',
      language: '',
      notes: '',
      createdAt: '2026-01-01T00:00:00Z',
      memberships: [
        {
          id: 100,
          groupId: 10,
          artistId: 1,
          artistName: 'An Yujin',
          startDate: '',
          endDate: '',
          notes: '',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    },
  ]

  it('appends group or notes only for colliding names and inherits group debut dates', () => {
    const groupsByArtist = buildGroupsByArtist(groups, false)
    const groupsWithDates = buildGroupsByArtist(groups, true)
    const dups = findDuplicateArtistNames([a1, a2, a3])

    expect(dups.has('an yujin')).toBe(true)
    expect(dups.has('iu')).toBe(false)

    expect(groupsWithDates.get(1)).toEqual(['IVE (2021-12-01 – present)'])
    expect(artistDisambiguator(a1, groupsByArtist)).toBe('IVE')
    expect(artistDisambiguator(a2, groupsByArtist)).toBe('Actress')

    expect(artistOptionLabel(a1, groupsByArtist, dups)).toBe('An Yujin (IVE)')
    expect(artistOptionLabel(a2, groupsByArtist, dups)).toBe('An Yujin (Actress)')
    expect(artistOptionLabel(a3, groupsByArtist, dups)).toBe('IU')
  })
})
