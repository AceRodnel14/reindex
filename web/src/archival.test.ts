import { describe, expect, test } from 'vitest'

import {
  activeMembersForGroups,
  cleanPath,
  defaultDriveId,
  defaultMediaTypeId,
  detectDateFromTitle,
  inferMediaLanguage,
  membershipActiveFor,
  normalizeLanguage,
  normalizeOptionalLanguage,
  parseFlexibleDate,
  reorderMediaTypeIds,
  resolveArtistLanguage,
  resolveMediaDateScope,
  suggestPath,
  syncMediaTypeTag,
} from './archival'
import type { Artist, Drive, Group, MediaType } from './api'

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

  test('normalizeOptionalLanguage allows blank and enforces 3-letter codes', () => {
    expect(normalizeOptionalLanguage('')).toBe('')
    expect(normalizeOptionalLanguage('   ')).toBe('')
    expect(normalizeOptionalLanguage('KOR')).toBe('kor')
    expect(normalizeOptionalLanguage('int')).toBe('int')
    expect(normalizeOptionalLanguage('ko')).toBeNull()
    expect(normalizeOptionalLanguage('123')).toBeNull()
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

  test('resolveMediaDateScope parses exact, YYMMDD, year-only, and blank inputs', () => {
    expect(resolveMediaDateScope('220621', '')).toEqual({ date: '2022-06-21', year: 2022, label: '2022-06-21' })
    expect(resolveMediaDateScope('2022-06-21', '2022')).toEqual({ date: '2022-06-21', year: 2022, label: '2022-06-21' })
    expect(resolveMediaDateScope('2022', '')).toEqual({ date: '', year: 2022, label: '2022' })
    expect(resolveMediaDateScope('', '2024')).toEqual({ date: '', year: 2024, label: '2024' })
    expect(resolveMediaDateScope('', '')).toEqual({ date: '', year: null, label: 'active lineup' })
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
        id: 1, name: 'G1', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', createdAt: '',
        memberships: [
          { id: 1, groupId: 1, artistId: 10, artistName: 'A', startDate: '2018', endDate: '2020', notes: '', createdAt: '' },
          { id: 2, groupId: 1, artistId: 11, artistName: 'B', startDate: '2018', endDate: '', notes: '', createdAt: '' },
        ],
      },
      {
        id: 2, name: 'G2', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', createdAt: '',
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
        language: '',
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

  test('defaultMediaTypeId prefers explicit default and falls back to first type', () => {
    const mk = (id: number, isDefault: boolean): MediaType => ({
      id, slug: `t${id}`, label: `T${id}`, pathTemplate: '{drive}/{media_type}/', folderPathTemplate: '', sortOrder: id * 10, isDefault, createdAt: '',
    })
    expect(defaultMediaTypeId([])).toBe(0)
    expect(defaultMediaTypeId([mk(1, false), mk(2, false)])).toBe(1)
    expect(defaultMediaTypeId([mk(1, false), mk(2, true)])).toBe(2)
  })

  test('reorderMediaTypeIds reorders items and keeps a default media type pinned first', () => {
    const withoutDefault = [
      { id: 1, isDefault: false },
      { id: 2, isDefault: false },
      { id: 3, isDefault: false },
    ]
    expect(reorderMediaTypeIds(withoutDefault, 3, 1)).toEqual([3, 1, 2])
    expect(reorderMediaTypeIds(withoutDefault, 1, 1)).toBeNull()

    const withDefault = [
      { id: 1, isDefault: true },
      { id: 2, isDefault: false },
      { id: 3, isDefault: false },
    ]
    // Dragging the pinned default type is a no-op
    expect(reorderMediaTypeIds(withDefault, 1, 3)).toBeNull()
    // Dropping a non-default row onto the pinned default row places it at index 1
    expect(reorderMediaTypeIds(withDefault, 3, 1)).toEqual([1, 3, 2])
    // Dropping index 1 onto index 0 is a no-op since it is already right below default
    expect(reorderMediaTypeIds(withDefault, 2, 1)).toBeNull()
    // Normal swap among non-default rows
    expect(reorderMediaTypeIds(withDefault, 2, 3)).toEqual([1, 3, 2])
  })

  test('suggestPath handles group, solo fallback, multi-group, folder templates, date tokens, and no drive', () => {
    const perf: MediaType = {
      id: 1, slug: 'performance', label: 'Performance',
      pathTemplate: '{drive}/{media_type}/{group_or_artist}/{year}/', folderPathTemplate: '', sortOrder: 10, isDefault: false, createdAt: '',
    }
    const movies: MediaType = {
      id: 2, slug: 'movies', label: 'Movies',
      pathTemplate: '{drive}/{media_type}/{language}/{year}/', folderPathTemplate: '', sortOrder: 20, isDefault: false, createdAt: '',
    }
    const musicPrograms: MediaType = {
      id: 3, slug: 'music_programs', label: 'Music Programs',
      pathTemplate: '{drive}/{media_type}/',
      folderPathTemplate: '{drive}/{media_type}/{date}/',
      sortOrder: 30, isDefault: true, createdAt: '',
    }
    const musicProgramsShort: MediaType = {
      ...musicPrograms,
      folderPathTemplate: '{drive}/{media_type}/{yymmdd}/',
    }
    const drive: Drive = { id: 1, name: 'Archive-01', rootPath: '', notes: '', isDefault: false, createdAt: '' }
    const s3Drive: Drive = { id: 2, name: 'aws', rootPath: 's3://example-bucket/', notes: '', isDefault: true, createdAt: '' }
    const g1: Group = { id: 1, name: 'TWICE', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', memberships: [], createdAt: '' }
    const g2: Group = { id: 2, name: 'ITZY', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', memberships: [], createdAt: '' }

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

    // File vs Folder path templates with {date} and {yymmdd}
    expect(suggestPath({ mediaType: musicPrograms, isFolder: false, drive: s3Drive, groups: [], primaryGroupId: null, artists: [], mediaDate: '2024-05-14', year: 2024 }))
      .toBe('s3://example-bucket/music_programs/')
    expect(suggestPath({ mediaType: musicPrograms, isFolder: true, drive: s3Drive, groups: [], primaryGroupId: null, artists: [], mediaDate: '2024-05-14', year: 2024 }))
      .toBe('s3://example-bucket/music_programs/2024-05-14/')
    expect(suggestPath({ mediaType: musicPrograms, isFolder: true, drive: s3Drive, groups: [], primaryGroupId: null, artists: [], mediaDate: '', year: 2024 }))
      .toBe('s3://example-bucket/music_programs/2024/')
    expect(suggestPath({ mediaType: musicProgramsShort, isFolder: true, drive: s3Drive, groups: [], primaryGroupId: null, artists: [], mediaDate: '2024-05-14', year: 2024 }))
      .toBe('s3://example-bucket/music_programs/240514/')
    // Folder falls back to file pathTemplate when folderPathTemplate is blank
    expect(suggestPath({ mediaType: perf, isFolder: true, drive, groups: [g1], primaryGroupId: 1, artists: [], year: 2023 }))
      .toBe('Archive-01/performance/TWICE/2023/')
  })

  test('resolveArtistLanguage inherits group language and allows independent artist overrides', () => {
    const itzy: Group = {
      id: 1, name: 'ITZY', pathName: '', aliases: '', debutDate: '2019-02-12', disbandDate: '', language: 'kor', notes: '', createdAt: '',
      memberships: [
        { id: 1, groupId: 1, artistId: 10, artistName: 'Yeji', startDate: '', endDate: '', notes: '', createdAt: '' },
        { id: 2, groupId: 1, artistId: 11, artistName: 'Lia', startDate: '', endDate: '', notes: '', createdAt: '' },
      ],
    }
    const hkt: Group = {
      id: 2, name: 'HKT48', pathName: '', aliases: '', debutDate: '2011', disbandDate: '', language: 'jpn', notes: '', createdAt: '',
      memberships: [
        { id: 3, groupId: 2, artistId: 12, artistName: 'Sakura', startDate: '2011', endDate: '2021-06-19', notes: '', createdAt: '' },
      ],
    }
    const lessera: Group = {
      id: 3, name: 'LE SSERAFIM', pathName: '', aliases: '', debutDate: '2022-05-02', disbandDate: '', language: 'kor', notes: '', createdAt: '',
      memberships: [
        { id: 4, groupId: 3, artistId: 12, artistName: 'Sakura', startDate: '', endDate: '', notes: '', createdAt: '' },
      ],
    }
    const groups = [itzy, hkt, lessera]

    const yeji: Artist = { id: 10, name: 'Yeji', aliases: '', photoUrl: '', language: '', notes: '', createdAt: '' }
    const lia: Artist = { id: 11, name: 'Lia', aliases: '', photoUrl: '', language: 'eng', notes: '', createdAt: '' }
    const sakura: Artist = { id: 12, name: 'Sakura', aliases: '', photoUrl: '', language: '', notes: '', createdAt: '' }
    const solo: Artist = { id: 13, name: 'IU', aliases: '', photoUrl: '', language: 'kor', notes: '', createdAt: '' }
    const unset: Artist = { id: 14, name: 'Guest', aliases: '', photoUrl: '', language: '', notes: '', createdAt: '' }

    // Yeji inherits kor from ITZY
    expect(resolveArtistLanguage(yeji, groups)).toEqual({ language: 'kor', inheritedFrom: 'ITZY' })
    // Lia overrides to eng without affecting Yeji
    expect(resolveArtistLanguage(lia, groups)).toEqual({ language: 'eng', inheritedFrom: null })
    // Sakura prefers active group language (kor) over ended group (jpn)
    expect(resolveArtistLanguage(sakura, groups)).toEqual({ language: 'kor', inheritedFrom: 'LE SSERAFIM' })
    // Standalone artist uses own language
    expect(resolveArtistLanguage(solo, groups)).toEqual({ language: 'kor', inheritedFrom: null })
    // Unconfigured artist stays empty
    expect(resolveArtistLanguage(unset, groups)).toEqual({ language: '', inheritedFrom: null })
  })

  test('inferMediaLanguage prefers selected group language and falls back to artist language for solo media', () => {
    const itzy: Group = {
      id: 1, name: 'ITZY', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: 'kor', notes: '', createdAt: '',
      memberships: [
        { id: 1, groupId: 1, artistId: 10, artistName: 'Yeji', startDate: '', endDate: '', notes: '', createdAt: '' },
        { id: 2, groupId: 1, artistId: 11, artistName: 'Lia', startDate: '', endDate: '', notes: '', createdAt: '' },
      ],
    }
    const xg: Group = {
      id: 2, name: 'XG', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: 'eng', notes: '', createdAt: '',
      memberships: [],
    }
    const legacyGroup: Group = {
      id: 3, name: 'Legacy', pathName: '', aliases: '', debutDate: '', disbandDate: '', language: '', notes: '', createdAt: '',
      memberships: [],
    }
    const allGroups = [itzy, xg, legacyGroup]
    const yeji: Artist = { id: 10, name: 'Yeji', aliases: '', photoUrl: '', language: '', notes: '', createdAt: '' }
    const lia: Artist = { id: 11, name: 'Lia', aliases: '', photoUrl: '', language: 'eng', notes: '', createdAt: '' }

    // Group media uses group language even when one member has a different artist override
    expect(inferMediaLanguage({ allGroups, selectedGroups: [itzy], primaryGroupId: 1, selectedArtists: [yeji, lia] })).toBe('kor')
    // Solo media for Lia uses Lia's override
    expect(inferMediaLanguage({ allGroups, selectedGroups: [], primaryGroupId: null, selectedArtists: [lia] })).toBe('eng')
    // Solo media for Yeji inherits ITZY's language
    expect(inferMediaLanguage({ allGroups, selectedGroups: [], primaryGroupId: null, selectedArtists: [yeji] })).toBe('kor')
    // Conflicting groups without primary group stay empty (defaults to int)
    expect(inferMediaLanguage({ allGroups, selectedGroups: [itzy, xg], primaryGroupId: null, selectedArtists: [] })).toBe('')
    // Setting primary group resolves multi-group language
    expect(inferMediaLanguage({ allGroups, selectedGroups: [itzy, xg], primaryGroupId: 2, selectedArtists: [] })).toBe('eng')
    // Existing group without configured language is not hijacked by one member's override
    expect(inferMediaLanguage({ allGroups, selectedGroups: [legacyGroup], primaryGroupId: 3, selectedArtists: [yeji, lia] })).toBe('')
  })
})
