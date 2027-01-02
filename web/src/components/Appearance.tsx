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
import {
  applyTheme,
  cacheTheme,
  COLOR_SWATCHES,
  currentDomainMode,
  currentTheme,
  DEFAULT_PALETTE,
  normalizeHex,
  normalizeTheme,
  onDomainModeChange,
  type Theme,
  type ThemeMode,
} from '../theme'
import { Logo } from './Logo'
import { ErrorNote, errMsg } from './ui'

const MODES: { value: ThemeMode; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto' },
]

/**
 * Mode, accent colour, and custom SVG app icon picker. Changes apply at once and are cached
 * in this browser. `onSave` persists them on the server; when it rejects, the last saved
 * value is restored.
 */
export function Appearance({ onSave }: { onSave?: (a: AppearanceData) => Promise<void> }) {
  const [theme, setTheme] = useState(() => currentTheme())
  const [domainMode, setDomainMode] = useState(() => currentDomainMode())
  const [hexInput, setHexInput] = useState(() => currentTheme().color ?? '')
  const icon = useAppIcon()
  const [error, setError] = useState<string | null>(null)
  const savedTheme = useRef(theme)
  const savedIcon = useRef(icon)
  const timer = useRef<number | undefined>(undefined)
  const themeSeq = useRef(0)
  const iconSeq = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const off = onDomainModeChange(() => setDomainMode(currentDomainMode()))
    return () => {
      off()
      window.clearTimeout(timer.current)
    }
  }, [])

  function changeTheme(patch: Partial<Theme>) {
    const next = normalizeTheme({ ...theme, ...patch })
    setTheme(next)
    if ('color' in patch) setHexInput(next.color ?? '')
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
          setHexInput(savedTheme.current.color ?? '')
          applyTheme(savedTheme.current)
          cacheTheme(savedTheme.current)
        },
      )
    }, 300)
  }

  function handleHexText(raw: string) {
    setHexInput(raw)
    const trimmed = raw.trim()
    if (trimmed === '') {
      changeTheme({ color: null })
      return
    }
    const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
    const norm = normalizeHex(candidate)
    if (norm) changeTheme({ color: norm })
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

  const pickerValue = theme.color ?? DEFAULT_PALETTE.light['--accent']
  const modeHint =
    theme.mode === 'default'
      ? `Follows this domain's default (${domainMode}). Choose Light, Dark, or Auto to override for this app.`
      : theme.mode === 'auto'
        ? "Auto follows your device's light or dark setting and ignores the domain default."
        : `Pinned to ${theme.mode} mode for this app (ignores the domain default).`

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
        <span className="hint">{modeHint}</span>
      </div>
      <div className="field">
        <span className="field-label" id="color-label">Accent colour</span>
        <div className="swatches" role="radiogroup" aria-labelledby="color-label">
          {COLOR_SWATCHES.map((s) => {
            const active = theme.color === s.hex
            return (
              <button
                key={s.hex}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${s.label} (${s.hex})`}
                title={`${s.label} (${s.hex})`}
                className={active ? 'swatch on' : 'swatch'}
                onClick={() => changeTheme({ color: s.hex })}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill={s.hex} />
                </svg>
              </button>
            )
          })}
        </div>
        <div className="color-row">
          <input
            id="accent-picker"
            type="color"
            className="color-picker"
            aria-label="Custom accent colour picker"
            value={pickerValue}
            onChange={(e) => changeTheme({ color: e.target.value })}
          />
          <input
            id="accent-hex"
            type="text"
            className="input mono color-hex"
            aria-label="Custom accent hex code"
            placeholder={DEFAULT_PALETTE.light['--accent']}
            maxLength={7}
            spellCheck={false}
            value={hexInput}
            onChange={(e) => handleHexText(e.target.value)}
            onBlur={() => setHexInput(theme.color ?? '')}
          />
          <button
            type="button"
            className="btn small"
            disabled={theme.color === null}
            onClick={() => changeTheme({ color: null })}
          >
            Reset colour
          </button>
        </div>
        <span className="hint">
          {theme.color === null ? `Using app default (${DEFAULT_PALETTE.light['--accent']}).` : `Custom colour ${theme.color}.`}
        </span>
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
