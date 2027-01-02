// Theme: mode (default/light/dark/auto) plus an optional custom #rrggbb hex colour.
// Default mode follows same-origin /.well-known/theme.json (overridable domain-wide by a
// reverse proxy); explicit light/dark/auto pins this app locally. Custom colours are applied
// through the CSSOM (allowed by style-src 'self', unlike inline style attributes).
export type ResolvedMode = 'light' | 'dark' | 'auto'
export type ThemeMode = 'default' | ResolvedMode
export type Theme = { mode: ThemeMode; color: string | null }

export type PaletteVar =
  | '--accent'
  | '--accent-strong'
  | '--accent-soft'
  | '--accent-contrast'
  | '--accent-glow'
  | '--accent-hi'
  | '--accent-lo'
  | '--bar-a'
  | '--bar-b'
  | '--bg'
  | '--surface'
  | '--surface-2'
  | '--hover'
  | '--text'
  | '--muted'
  | '--border'
  | '--border-strong'

export type PaletteTokens = Record<PaletteVar, string>
export type ThemePalette = { light: PaletteTokens; dark: PaletteTokens }

/** Reindex's default paired teal hex palette (synced with styles.css by theme.test.ts). */
export const DEFAULT_PALETTE: ThemePalette = {
  light: {
    '--accent': '#0b7a70',
    '--accent-strong': '#076e65',
    '--accent-soft': '#e3fcfa',
    '--accent-contrast': '#ffffff',
    '--accent-glow': '#1eebc8',
    '--accent-hi': '#3aeec9',
    '--accent-lo': '#03635f',
    '--bar-a': '#0b8379',
    '--bar-b': '#088166',
    '--bg': '#f1f9f8',
    '--surface': '#fbfdfd',
    '--surface-2': '#f4fafa',
    '--hover': '#e6f5f3',
    '--text': '#152322',
    '--muted': '#587472',
    '--border': '#d9e8e6',
    '--border-strong': '#b9d0ce',
  },
  dark: {
    '--accent': '#4defe1',
    '--accent-strong': '#6ef7eb',
    '--accent-soft': '#143d3a',
    '--accent-contrast': '#0b1017',
    '--accent-glow': '#1eebc8',
    '--accent-hi': '#3aeec9',
    '--accent-lo': '#03635f',
    '--bar-a': '#138177',
    '--bar-b': '#10846a',
    '--bg': '#0f1a19',
    '--surface': '#142422',
    '--surface-2': '#1a2d2c',
    '--hover': '#203735',
    '--text': '#eaf1f0',
    '--muted': '#99b2b0',
    '--border': '#25413e',
    '--border-strong': '#365e5a',
  },
}

/** Curated user-selectable hex swatches (each derives an AA-safe light/dark hex palette). */
export const COLOR_SWATCHES: readonly { hex: string; label: string }[] = [
  { hex: '#2563eb', label: 'Sapphire' },
  { hex: '#0891b2', label: 'Ocean' },
  { hex: '#059669', label: 'Emerald' },
  { hex: '#7c3aed', label: 'Violet' },
  { hex: '#db2777', label: 'Rose' },
  { hex: '#dc2626', label: 'Crimson' },
  { hex: '#d97706', label: 'Amber' },
  { hex: '#334155', label: 'Slate' },
]

export const DOMAIN_THEME_PATH = '/.well-known/theme.json'
const CACHE_KEY = 'app.theme'
const DOMAIN_CACHE_KEY = 'app.domainMode'
const MODES: ThemeMode[] = ['default', 'light', 'dark', 'auto']
const HEX_RE = /^#[0-9a-fA-F]{6}$/

export function isResolvedMode(v: unknown): v is ResolvedMode {
  return v === 'light' || v === 'dark' || v === 'auto'
}

export function normalizeHex(v: unknown): string | null {
  return typeof v === 'string' && HEX_RE.test(v) ? v.toLowerCase() : null
}

export function normalizeTheme(t: Partial<Theme> | null | undefined): Theme {
  const mode = MODES.includes(t?.mode as ThemeMode) ? (t!.mode as ThemeMode) : 'default'
  return { mode, color: normalizeHex(t?.color) }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.slice(1)
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]
}

function rgbToHex(r: number, g: number, b: number): string {
  const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l * 100]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360
  const sa = Math.max(0, Math.min(100, s)) / 100
  const li = Math.max(0, Math.min(100, l)) / 100
  const a = sa * Math.min(li, 1 - li)
  const k = (n: number) => (n + hue / 30) % 12
  const f = (n: number) => li - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return rgbToHex(f(0), f(8), f(4))
}

function luminance(hex: string): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = hexToRgb(hex).map(lin) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2.1 contrast ratio between two #RRGGBB hex colours. */
export function contrastRatio(hexA: string, hexB: string): number {
  const a = luminance(hexA)
  const b = luminance(hexB)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function fitDarker(h: number, s: number, l: number, against: string, min = 4.55): string {
  let li = l
  while (li > 4 && contrastRatio(hslToHex(h, s, li), against) < min) li -= 1
  return hslToHex(h, s, li)
}

function fitLighter(h: number, s: number, l: number, against: string, min = 4.55): string {
  let li = l
  while (li < 96 && contrastRatio(hslToHex(h, s, li), against) < min) li += 1
  return hslToHex(h, s, li)
}

/** Derive a paired AA-compliant light/dark #rrggbb hex palette from any custom #RRGGBB colour. */
export function paletteFromHex(color: string): ThemePalette {
  const norm = normalizeHex(color) ?? DEFAULT_PALETTE.light['--accent']
  const [h, s] = rgbToHsl(...hexToRgb(norm))
  const gray = s < 8
  const satAccL = gray ? 0 : Math.max(55, Math.min(90, Math.round(s)))
  const satAccD = gray ? 0 : Math.max(55, Math.min(84, Math.round(s)))
  const satBarL = gray ? 0 : Math.max(50, Math.min(88, Math.round(s)))
  const satBarD = gray ? 0 : Math.max(45, Math.min(74, Math.round(s)))
  const satTintL = gray ? 0 : Math.min(40, Math.max(16, Math.round(s * 0.45)))
  const satTintD = gray ? 0 : Math.min(28, Math.max(14, Math.round(s * 0.32)))

  const bgL = hslToHex(h, satTintL, 96)
  const softL = hslToHex(h, gray ? 0 : Math.max(45, Math.min(80, satAccL)), 94)
  const bgD = hslToHex(h, satTintD, 8)
  const surf2D = hslToHex(h, satTintD, 14)
  const softD = hslToHex(h, gray ? 0 : Math.max(32, Math.min(50, Math.round(satAccD * 0.6))), 16)
  const accD = fitLighter(h, satAccD, 62, softD, 4.55)
  let accStrongD = fitLighter(h, gray ? 0 : Math.min(90, satAccD + 6), 70, '#0b1017', 6.5)
  if (contrastRatio(accStrongD, '#0b1017') < contrastRatio(accD, '#0b1017')) {
    accStrongD = fitLighter(h, satAccD, 74, '#0b1017', 6.5)
  }

  return {
    light: {
      '--accent': fitDarker(h, satAccL, 42, softL, 4.55),
      '--accent-strong': fitDarker(h, gray ? 0 : Math.min(94, satAccL + 4), 33, '#ffffff', 6),
      '--accent-soft': softL,
      '--accent-contrast': '#ffffff',
      '--accent-glow': hslToHex(h - 5, satAccL, 52),
      '--accent-hi': hslToHex(h - 7, satAccL, 58),
      '--accent-lo': hslToHex(h + 3, gray ? 0 : Math.min(100, satAccL + 10), 20),
      '--bar-a': fitDarker(h, satBarL, 38, '#ffffff', 4.55),
      '--bar-b': fitDarker(h - 8, gray ? 0 : Math.min(92, satBarL + 4), 44, '#ffffff', 4.55),
      '--bg': bgL,
      '--surface': hslToHex(h, satTintL, 99),
      '--surface-2': hslToHex(h, satTintL, 97),
      '--hover': hslToHex(h, gray ? 0 : Math.min(45, satTintL + 4), 93),
      '--text': hslToHex(h, gray ? 0 : 24, 11),
      '--muted': fitDarker(h, gray ? 0 : 14, 40, bgL, 4.6),
      '--border': hslToHex(h, gray ? 0 : 24, 88),
      '--border-strong': hslToHex(h, gray ? 0 : 20, 77),
    },
    dark: {
      '--accent': accD,
      '--accent-strong': accStrongD,
      '--accent-soft': softD,
      '--accent-contrast': '#0b1017',
      '--accent-glow': hslToHex(h - 5, satAccD, 52),
      '--accent-hi': hslToHex(h - 7, satAccD, 58),
      '--accent-lo': hslToHex(h + 3, gray ? 0 : Math.min(100, satAccD + 10), 20),
      '--bar-a': fitDarker(h, satBarD, 36, '#ffffff', 4.55),
      '--bar-b': fitDarker(h - 8, gray ? 0 : Math.min(80, satBarD + 5), 42, '#ffffff', 4.55),
      '--bg': bgD,
      '--surface': hslToHex(h, satTintD, 11),
      '--surface-2': surf2D,
      '--hover': hslToHex(h, satTintD, 17),
      '--text': hslToHex(h, gray ? 0 : 20, 93),
      '--muted': fitLighter(h, gray ? 0 : 14, 65, surf2D, 4.6),
      '--border': hslToHex(h, satTintD, 20),
      '--border-strong': hslToHex(h, satTintD, 29),
    },
  }
}

export function themeVars(color: string, dark: boolean): PaletteTokens {
  const p = paletteFromHex(color)
  return dark ? p.dark : p.light
}

const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
let current: Theme = { mode: 'default', color: null }
let domainMode: ResolvedMode = 'light'
const VAR_NAMES = Object.keys(DEFAULT_PALETTE.light) as PaletteVar[]
const domainListeners = new Set<() => void>()

export const currentTheme = (): Theme => current
export const currentDomainMode = (): ResolvedMode => domainMode

export function effectiveMode(mode: ThemeMode = current.mode, domain: ResolvedMode = domainMode): ResolvedMode {
  return mode === 'default' ? domain : mode
}

export function onDomainModeChange(fn: () => void): () => void {
  domainListeners.add(fn)
  return () => {
    domainListeners.delete(fn)
  }
}

export function applyTheme(t: Theme): void {
  current = normalizeTheme(t)
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const eff = effectiveMode(current.mode)
  if (eff === 'light') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', eff)
  for (const v of VAR_NAMES) root.style.removeProperty(v)
  if (current.color === null) return
  const dark = eff === 'dark' || (eff === 'auto' && !!darkQuery?.matches)
  for (const [k, v] of Object.entries(themeVars(current.color, dark))) root.style.setProperty(k, v)
}

export function setDomainMode(mode: ResolvedMode): void {
  if (!isResolvedMode(mode) || mode === domainMode) return
  domainMode = mode
  if (typeof document !== 'undefined') {
    try {
      localStorage.setItem(DOMAIN_CACHE_KEY, mode)
    } catch {
      /* storage unavailable */
    }
  }
  if (current.mode === 'default') applyTheme(current)
  for (const fn of domainListeners) fn()
}

export async function refreshDomainMode(fetchFn: typeof fetch | undefined = globalThis.fetch): Promise<ResolvedMode> {
  if (typeof fetchFn !== 'function') return domainMode
  try {
    const res = await fetchFn(DOMAIN_THEME_PATH, { cache: 'no-store', headers: { Accept: 'application/json' } })
    if (res.ok) {
      const data = (await res.json()) as { mode?: unknown }
      if (isResolvedMode(data?.mode)) setDomainMode(data.mode)
    }
  } catch {
    /* offline or unreachable */
  }
  return domainMode
}

darkQuery?.addEventListener?.('change', () => applyTheme(current))
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && current.mode === 'default') void refreshDomainMode()
  })
}

export function cacheTheme(t: Theme): void {
  if (typeof document === 'undefined') return
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(normalizeTheme(t)))
  } catch {
    /* storage unavailable */
  }
}

export function applyCachedTheme(): void {
  if (typeof document !== 'undefined') {
    try {
      const rawDomain = localStorage.getItem(DOMAIN_CACHE_KEY)
      if (isResolvedMode(rawDomain)) domainMode = rawDomain
      const raw = localStorage.getItem(CACHE_KEY)
      current = raw ? normalizeTheme(JSON.parse(raw) as Partial<Theme>) : { mode: 'default', color: null }
    } catch {
      /* ignore */
    }
  }
  applyTheme(current)
  void refreshDomainMode()
}
