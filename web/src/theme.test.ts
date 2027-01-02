/// <reference types="node" />
import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import {
  COLOR_SWATCHES,
  contrastRatio,
  currentDomainMode,
  DEFAULT_PALETTE,
  effectiveMode,
  normalizeHex,
  normalizeTheme,
  paletteFromHex,
  refreshDomainMode,
  setDomainMode,
  type ThemePalette,
} from './theme'

function assertPaletteAA(palette: ThemePalette, label: string) {
  for (const [modeName, p] of [['light', palette.light], ['dark', palette.dark]] as const) {
    expect(contrastRatio(p['--text'], p['--bg']), `${label} ${modeName} text/bg`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--text'], p['--surface']), `${label} ${modeName} text/surface`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--muted'], p['--bg']), `${label} ${modeName} muted/bg`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--muted'], p['--surface-2']), `${label} ${modeName} muted/surface-2`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--accent'], p['--surface']), `${label} ${modeName} accent/surface`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--accent'], p['--accent-soft']), `${label} ${modeName} accent/accent-soft`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--accent-contrast'], p['--accent']), `${label} ${modeName} accent-contrast/accent`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(p['--accent-contrast'], p['--accent-strong']), `${label} ${modeName} accent-contrast/accent-strong`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#ffffff', p['--bar-a']), `${label} ${modeName} white/bar-a`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#ffffff', p['--bar-b']), `${label} ${modeName} white/bar-b`).toBeGreaterThanOrEqual(4.5)
  }
}

describe('theme', () => {
  test('normalizeTheme defaults to default mode and null color', () => {
    expect(normalizeTheme(null)).toEqual({ mode: 'default', color: null })
    expect(normalizeTheme({ mode: 'bogus' as never, color: 'not-hex' })).toEqual({ mode: 'default', color: null })
    expect(normalizeTheme({ mode: 'dark', color: '#2563EB' })).toEqual({ mode: 'dark', color: '#2563eb' })
    expect(normalizeHex('#00aabb')).toBe('#00aabb')
    expect(normalizeHex('#fff')).toBeNull()
  })

  test('DEFAULT_PALETTE meets WCAG AA in light and dark modes', () => {
    assertPaletteAA(DEFAULT_PALETTE, 'DEFAULT_PALETTE')
  })

  test('curated swatches and custom hex colours derive AA palettes', () => {
    for (const s of COLOR_SWATCHES) {
      assertPaletteAA(paletteFromHex(s.hex), s.label)
    }
    for (const hex of ['#000000', '#ffffff', '#ffff00', '#00ff00', '#ff00ff']) {
      assertPaletteAA(paletteFromHex(hex), hex)
    }
  })

  test('effectiveMode resolves default via domain mode and keeps explicit overrides pinned', () => {
    expect(effectiveMode('default', 'dark')).toBe('dark')
    expect(effectiveMode('light', 'dark')).toBe('light')
    expect(effectiveMode('dark', 'light')).toBe('dark')
    expect(effectiveMode('auto', 'dark')).toBe('auto')
  })

  test('refreshDomainMode updates domain mode from /.well-known/theme.json', async () => {
    setDomainMode('light')
    const okFetch = (async () => new Response(JSON.stringify({ mode: 'dark' }), { status: 200 })) as typeof fetch
    expect(await refreshDomainMode(okFetch)).toBe('dark')
    expect(currentDomainMode()).toBe('dark')
    setDomainMode('light')
  })
})

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')

test('styles.css defaults match DEFAULT_PALETTE light and dark tokens', () => {
  const light = css.slice(0, css.indexOf('@media'))
  const dark = css.slice(css.indexOf(":root[data-theme='dark']"), css.indexOf('* { box-sizing'))
  for (const [block, tokens, isDark] of [
    [light, DEFAULT_PALETTE.light, false],
    [dark, DEFAULT_PALETTE.dark, true],
  ] as const) {
    for (const [k, v] of Object.entries(tokens)) {
      if (isDark && v === DEFAULT_PALETTE.light[k as keyof typeof DEFAULT_PALETTE.light]) continue
      expect(block, `${k} dark=${isDark}`).toContain(`${k}: ${v};`)
    }
  }
})
