import { describe, expect, test } from 'vitest'

import {
  activeMembersForGroups,
  cleanPath,
  defaultDriveId,
  detectDateFromTitle,
  membershipActiveFor,
  normalizeLanguage,
  parseFlexibleDate,
  suggestPath,
  syncMediaTypeTag,
} from './archival'
import type { Drive, Group, MediaType } from './api'

describe('archival helpers', () => {
  test('normalizeLanguage defaults blank to int and enforces 3-letter codes', () => {
    expect(normalizeLanguage('')).toBe('int')
    expect(normalizeLanguage('   ')).toBe('int')
    expect(normalizeLanguage('ENG')).toBe('eng')
    expect(normalizeLanguage(' kor ')).toBe('kor')
    expect(normalizeLanguage('int')).toBe('int')
    expect(normalizeLanguage('en')).toBeNull()
    expect(normalizeLanguage('english')).toBeNull()
    expect(normalizeLanguage('123')).toBeNull()
    expect(normalizeLanguage('en-')).toBeNull()
  })

  test('parseFlexibleDate supports YYYY, YYMMDD, and YYYY-MM-DD', () => {
    expect(parseFlexibleDate('')).toBe('')
    expect(parseFlexibleDate('2021')).toBe('2021')
    expect(parseFlexibleDate('230514')).toBe('2023-05-14')
    expect(parseFlexibleDate('991231')).toBe('1999-12-31')
    expect(parseFlexibleDate('2023-05-14')).toBe('2023-05-14')
    expect(parseFlexibleDate('230230')).toBeNull()
    expect(parseFlexibleDate('bogus')).toBeNull()
  })

  test('detectDateFromTitle finds valid YYMMDD tokens', () => {
    expect(detectDateFromTitle('230514 TWICE Concert.mp4')).toEqual({ date: '2023-05-14', year: 2023 })
    expect(detectDateFromTitle('[210801] Knowing Bros.mkv')).toEqual({ date: '2021-08-01', year: 2021 })
    expect(detectDateFromTitle('880514 Classic.mp4')).toEqual({ date: '1988-05-14', year: 1988 })
    expect(detectDateFromTitle('Movie 1080p.mkv')).toBeNull()
  })

  test('defaultDriveId prefers explicit default and falls back to sole drive', () => {
    const mk = (id: number, name: string, isDefault: boolean): Drive => ({
      id, name, rootPath: '', notes: '', isDefault, createdAt: '',
    })
    expect(defaultDriveId([])).toBeNull()
    expect(defaultDriveId([mk(1, 'aws', false)])).toBe(1)
    expect(defaultDriveId([mk(1, 'aws', false), mk(2, 'nas', true)])).toBe(2)
    expect(defaultDriveId([mk(1, 'aws', false), mk(2, 'nas', false)])).toBeNull()
  })

  test('syncMediaTypeTag swaps media type slug while keeping user tags', () => {
    expect(syncMediaTypeTag([], null, 'performance')).toEqual(['performance'])
    expect(syncMediaTypeTag(['performance', 'eng-sub'], 'performance', 'series')).toEqual(['series', 'eng-sub'])
    expect(syncMediaTypeTag(['eng-sub'], 'performance', 'movies')).toEqual(['movies', 'eng-sub'])
    expect(syncMediaTypeTag(['movies', '4k'], 'series', 'movies')).toEqual(['movies', '4k'])
  })

  test('cleanPath preserves s3:// URL schemes', () => {
    expect(cleanPath('s3://example-bucket/series/kor/2024')).toBe('s3://example-bucket/series/kor/2024/')
  })

  test('membershipActiveFor checks date and year overlap', () => {
    expect(membershipActiveFor('2021-06-01', '', '2021-05-14', 2021)).toBe(false)
    expect(membershipActiveFor('2021-06-01', '', '2021-07-01', 2021)).toBe(true)
    expect(membershipActiveFor('2018', '2020', '', 2021)).toBe(false)
    expect(membershipActiveFor('2018', '2020-08-01', '', 2020)).toBe(true)
  })

  test('activeMembersForGroups filters by date and deduplicates across groups', () => {
    const groups: Group[] = [
      {
        id: 1, name: 'G1', pathName: '', aliases: '', debutDate: '', disbandDate: '', notes: '', createdAt: '',
        memberships: [
          { id: 1, groupId: 1, artistId: 10, artistName: 'A', startDate: '2018', endDate: '2020', notes: '', createdAt: '' },
          { id: 2, groupId: 1, artistId: 11, artistName: 'B', startDate: '2018', endDate: '', notes: '', createdAt: '' },
        ],
      },
      {
        id: 2, name: 'G2', pathName: '', aliases: '', debutDate: '', disbandDate: '', notes: '', createdAt: '',
        memberships: [
          { id: 3, groupId: 2, artistId: 11, artistName: 'B', startDate: '2021', endDate: '', notes: '', createdAt: '' },
          { id: 4, groupId: 2, artistId: 12, artistName: 'C', startDate: '2022', endDate: '', notes: '', createdAt: '' },
        ],
      },
    ]
    expect(activeMembersForGroups(groups, [1, 2], '2021-09-01', 2021)).toEqual([11])
    expect(activeMembersForGroups(groups, [1, 2], '2023-01-01', 2023)).toEqual([11, 12])
  })

  test('activeMembersForGroups inherits group debut/disband dates and allows member overrides', () => {
    const groups: Group[] = [
      {
        id: 1,
        name: 'ProjectGroup',
        pathName: '',
        aliases: '',
        debutDate: '2018-10-29',
        disbandDate: '2021-04-29',
        notes: '',
        createdAt: '',
        memberships: [
          // Blank start/end inherits group debut and disband dates
          { id: 1, groupId: 1, artistId: 10, artistName: 'FullRun', startDate: '', endDate: '', notes: '', createdAt: '' },
          // Member who left early overrides only endDate
          { id: 2, groupId: 1, artistId: 11, artistName: 'LeftEarly', startDate: '', endDate: '2020-01-01', notes: '', createdAt: '' },
        ],
      },
    ]
    expect(activeMembersForGroups(groups, [1], '2018-01-01', 2018)).toEqual([])
    expect(activeMembersForGroups(groups, [1], '2019-06-01', 2019)).toEqual([10, 11])
    expect(activeMembersForGroups(groups, [1], '2020-06-01', 2020)).toEqual([10])
    expect(activeMembersForGroups(groups, [1], '2022-01-01', 2022)).toEqual([])
  })

  test('suggestPath handles group, solo fallback, multi-group, and no drive', () => {
    const perf: MediaType = {
      id: 1, slug: 'performance', label: 'Performance',
      pathTemplate: '{drive}/{media_type}/{group_or_artist}/{year}/', sortOrder: 10, createdAt: '',
    }
    const movies: MediaType = {
      id: 2, slug: 'movies', label: 'Movies',
      pathTemplate: '{drive}/{media_type}/{language}/{year}/', sortOrder: 20, createdAt: '',
    }
    const drive: Drive = { id: 1, name: 'Archive-01', rootPath: '', notes: '', isDefault: false, createdAt: '' }
    const s3Drive: Drive = { id: 2, name: 'aws', rootPath: 's3://example-bucket/', notes: '', isDefault: true, createdAt: '' }
    const g1: Group = { id: 1, name: 'TWICE', pathName: '', aliases: '', debutDate: '', disbandDate: '', notes: '', memberships: [], createdAt: '' }
    const g2: Group = { id: 2, name: 'ITZY', pathName: '', aliases: '', debutDate: '', disbandDate: '', notes: '', memberships: [], createdAt: '' }

    expect(suggestPath({ mediaType: perf, drive, groups: [g1], primaryGroupId: 1, artists: [], year: 2023 }))
      .toBe('Archive-01/performance/TWICE/2023/')
    expect(suggestPath({ mediaType: perf, drive, groups: [], primaryGroupId: null, artists: [{ id: 1, name: 'IU' }], year: 2022 }))
      .toBe('Archive-01/performance/IU/2022/')
    expect(suggestPath({ mediaType: perf, drive, groups: [g1, g2], primaryGroupId: null, artists: [], year: 2023 }))
      .toBe('Archive-01/performance/various/2023/')
    expect(suggestPath({ mediaType: movies, groups: [], primaryGroupId: null, artists: [], year: 2021 }))
      .toBe('movies/int/2021/')
    expect(suggestPath({ mediaType: movies, drive, groups: [], primaryGroupId: null, artists: [], year: 2024, language: 'KOR' }))
      .toBe('Archive-01/movies/kor/2024/')
    expect(suggestPath({ mediaType: movies, drive: s3Drive, groups: [], primaryGroupId: null, artists: [], year: 2024, language: 'kor' }))
      .toBe('s3://example-bucket/movies/kor/2024/')
  })
})
