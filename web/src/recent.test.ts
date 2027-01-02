import { describe, expect, test } from 'vitest'

import type { MediaType } from './api'
import {
  nextCatalogSort,
  orderByRecentIds,
  orderByRecentStrings,
  orderMediaTypesWithRecent,
} from './recent'

const mkType = (id: number, label: string, isDefault = false): MediaType => ({
  id,
  slug: label.toLowerCase(),
  label,
  pathTemplate: '{drive}/{media_type}/',
  folderPathTemplate: '',
  sortOrder: id * 10,
  isDefault,
  createdAt: '',
})

describe('recent ordering helpers', () => {
  test('orderMediaTypesWithRecent pins default first, then recent, then configured order', () => {
    const types = [
      mkType(1, 'Music', true),
      mkType(2, 'Concert'),
      mkType(3, 'Events'),
      mkType(4, 'Showcase'),
      mkType(5, 'Movies'),
    ]
    // Showcase then Movies were recently used; Music is default
    expect(orderMediaTypesWithRecent(types, [4, 5, 1, 999]).map((t) => t.id)).toEqual([1, 4, 5, 2, 3])
    // Empty recent cache keeps configured order
    expect(orderMediaTypesWithRecent(types, []).map((t) => t.id)).toEqual([1, 2, 3, 4, 5])
  })

  test('orderMediaTypesWithRecent puts recent first when no default is configured', () => {
    const types = [
      mkType(1, 'Music'),
      mkType(2, 'Concert'),
      mkType(3, 'Showcase'),
    ]
    expect(orderMediaTypesWithRecent(types, [3, 2]).map((t) => t.id)).toEqual([3, 2, 1])
  })

  test('orderByRecentIds floats recently used groups/artists to the top without duplicates', () => {
    const items = [
      { id: 1, name: 'aespa' },
      { id: 2, name: 'ITZY' },
      { id: 3, name: 'IVE' },
      { id: 4, name: 'TWICE' },
    ]
    expect(orderByRecentIds(items, [4, 2, 4, 99]).map((x) => x.name)).toEqual(['TWICE', 'ITZY', 'aespa', 'IVE'])
    expect(orderByRecentIds(items, []).map((x) => x.name)).toEqual(['aespa', 'ITZY', 'IVE', 'TWICE'])
  })

  test('orderByRecentStrings orders languages by recency while preserving remaining order', () => {
    const langs = ['int', 'eng', 'kor', 'jpn', 'zho']
    expect(orderByRecentStrings(langs, ['kor', 'jpn', 'fra'])).toEqual(['kor', 'jpn', 'int', 'eng', 'zho'])
    expect(orderByRecentStrings(langs, [])).toEqual(langs)
  })

  test('nextCatalogSort cycles default -> first dir -> flipped dir -> default', () => {
    const d0 = { sortBy: '' as const, order: 'asc' as const }
    const d1 = nextCatalogSort(d0, 'date')
    expect(d1).toEqual({ sortBy: 'date', order: 'desc' })
    const d2 = nextCatalogSort(d1, 'date')
    expect(d2).toEqual({ sortBy: 'date', order: 'asc' })
    const d3 = nextCatalogSort(d2, 'date')
    expect(d3).toEqual({ sortBy: '', order: 'asc' })

    const t1 = nextCatalogSort(d1, 'title')
    expect(t1).toEqual({ sortBy: 'title', order: 'asc' })
    const t2 = nextCatalogSort(t1, 'title')
    expect(t2).toEqual({ sortBy: 'title', order: 'desc' })
    const t3 = nextCatalogSort(t2, 'title')
    expect(t3).toEqual({ sortBy: '', order: 'asc' })
  })
})
