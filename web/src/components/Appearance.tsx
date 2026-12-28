import { useEffect, useRef, useState, type ChangeEvent } from 'react'

import type { AppearanceData } from '../api'
import {
  applyIcon,
  cacheIcon,
  currentIcon,
  MAX_ICON_BYTES,
  sanitizeSvgToDataUrl,
  useAppIcon,
} from '../icon'
import { applyTheme, cacheTheme, currentTheme, DEFAULT_HUE, normalizeTheme, type Theme, type ThemeMode } from '../theme'
import { Logo } from './Logo'
import { ErrorNote, errMsg } from './ui'

const MODES: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto' },
]
const STOPS = Array.from({ length: 13 }, (_, i) => `hsl(${i * 30} 85% 50%)`).join(', ')

/**
 * Mode, accent colour, and custom SVG app icon picker. Changes apply at once and are cached
 * in this browser. `onSave` persists them on the server; when it rejects, the last saved
 * value is restored.
 */
export function Appearance({ onSave }: { onSave?: (a: AppearanceData) => Promise<void> }) {
  // Start from the theme and icon applied right now, not from a possibly stale copy.
  const [theme, setTheme] = useState(() => currentTheme())
  const icon = useAppIcon()
  const [error, setError] = useState<string | null>(null)
  const savedTheme = useRef(theme)
  const savedIcon = useRef(icon)
  const timer = useRef<number | undefined>(undefined)
  const themeSeq = useRef(0)
  const iconSeq = useRef(0)
  const sliderRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Draw the slider track gradient through the CSSOM (inline style attributes are blocked by the CSP).
    sliderRef.current?.style.setProperty('--stops', STOPS)
    return () => window.clearTimeout(timer.current)
  }, [])

  function changeTheme(patch: Partial<Theme>) {
    const next = normalizeTheme({ ...theme, ...patch })
    setTheme(next)
    applyTheme(next)
    cacheTheme(next)
    if (!onSave) {
      savedTheme.current = next
      return
    }
    window.clearTimeout(timer.current)
    const mine = ++themeSeq.current
    timer.current = window.setTimeout(() => {
      onSave({ ...next, icon: currentIcon() }).then(
        () => {
          savedTheme.current = next
          if (mine === themeSeq.current) setError(null)
        },
        (e: unknown) => {
          if (mine !== themeSeq.current) return
          setError(e instanceof Error ? e.message : 'Could not save appearance')
          setTheme(savedTheme.current)
          applyTheme(savedTheme.current)
          cacheTheme(savedTheme.current)
        },
      )
    }, 300)
  }

  function commitIcon(nextIcon: string | null) {
    const prevIcon = savedIcon.current
    applyIcon(nextIcon)
    cacheIcon(nextIcon)
    if (!onSave) {
      savedIcon.current = nextIcon
      setError(null)
      return
    }
    setError(null)
    const mine = ++iconSeq.current
    onSave({ ...currentTheme(), icon: nextIcon }).then(
      () => {
        savedIcon.current = nextIcon
        if (mine === iconSeq.current) setError(null)
      },
      (e: unknown) => {
        if (mine !== iconSeq.current) return
        setError(e instanceof Error ? e.message : 'Could not save the icon')
        applyIcon(prevIcon)
        cacheIcon(prevIcon)
      },
    )
  }

  async function handleIconFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const file = input.files?.[0]
    // Reset input value so re-selecting the same file triggers onChange again.
    input.value = ''
    if (!file) return
    try {
      if (file.size > MAX_ICON_BYTES) {
        throw new Error('Icon SVG must be 32 KB or smaller.')
      }
      const text = await file.text()
      const dataUrl = sanitizeSvgToDataUrl(text)
      commitIcon(dataUrl)
    } catch (err: unknown) {
      setError(errMsg(err))
    }
  }

  return (
    <div className="stack">
      <div className="field">
        <span className="field-label" id="mode-label">Mode</span>
        <div className="seg" role="radiogroup" aria-labelledby="mode-label">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={theme.mode === m.value}
              className={theme.mode === m.value ? 'on' : ''}
              onClick={() => changeTheme({ mode: m.value })}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="hint">Auto follows your device's light or dark setting.</span>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="hue">Accent colour</label>
        <input
          ref={sliderRef}
          id="hue"
          className="hue"
          type="range"
          min={0}
          max={359}
          step={1}
          value={theme.hue ?? DEFAULT_HUE}
          onChange={(e) => changeTheme({ hue: Number(e.target.value) })}
          aria-valuetext={theme.hue === null ? 'Default' : `Hue ${theme.hue}`}
        />
        <div className="row between">
          <span className="hint">{theme.hue === null ? 'Default' : `Custom hue ${theme.hue}`}</span>
          <button
            type="button"
            className="btn small"
            disabled={theme.hue === null}
            onClick={() => changeTheme({ hue: null })}
          >
            Reset colour
          </button>
        </div>
      </div>
      <div className="field">
        <span className="field-label" id="icon-label">App icon</span>
        <div className="icon-picker">
          <div className="icon-preview">
            <Logo height={32} />
          </div>
          <div className="row">
            <input
              ref={fileRef}
              type="file"
              accept=".svg,image/svg+xml"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => void handleIconFile(e)}
            />
            <button
              type="button"
              className="btn small"
              aria-describedby="icon-label"
              onClick={() => fileRef.current?.click()}
            >
              {icon ? 'Change SVG…' : 'Choose SVG…'}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={icon === null}
              onClick={() => commitIcon(null)}
            >
              Reset icon
            </button>
          </div>
        </div>
        <span className="hint">SVG up to 32 KB. Saved on the server.</span>
      </div>
      {error && <ErrorNote error={error} />}
    </div>
  )
}
