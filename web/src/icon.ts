import { useSyncExternalStore } from 'react'

export const MAX_ICON_BYTES = 32 * 1024
export const CACHE_KEY = 'app.icon'

const SVG_DATA_URL_PREFIX = 'data:image/svg+xml;base64,'
const SVG_NS = 'http://www.w3.org/2000/svg'
const DEFAULT_FAVICON = '/favicon.svg'
const MAX_DATA_URL_LEN = SVG_DATA_URL_PREFIX.length + Math.ceil(MAX_ICON_BYTES / 3) * 4

const DISALLOWED_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
])

const BASE64_RE = /^[A-Za-z0-9+/]+=*$/
const NUMERIC_DIM_RE = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i

export function isValidIconDataUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false
  if (!v.startsWith(SVG_DATA_URL_PREFIX)) return false
  if (v.length > MAX_DATA_URL_LEN) return false
  const payload = v.slice(SVG_DATA_URL_PREFIX.length)
  if (payload.length === 0 || payload.length % 4 !== 0) return false
  return BASE64_RE.test(payload)
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunkSize = 0x2000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    bin += String.fromCharCode(...chunk)
  }
  return btoa(bin)
}

function sanitizeElement(el: Element): void {
  for (const attr of Array.from(el.attributes)) {
    const local = (attr.localName || attr.name.split(':').pop() || attr.name).toLowerCase()
    if (local.startsWith('on') || (local === 'href' && !attr.value.trim().startsWith('#'))) {
      if (attr.namespaceURI) el.removeAttributeNS(attr.namespaceURI, attr.localName)
      else el.removeAttribute(attr.name)
    }
  }

  for (const node of Array.from(el.childNodes)) {
    // Strip processing instructions (nodeType 7) which the server rejects inside SVG XML.
    if (node.nodeType === 7) {
      el.removeChild(node)
      continue
    }
    if (node.nodeType !== 1) continue
    const child = node as Element
    const name = (child.localName || child.tagName).toLowerCase()
    if (DISALLOWED_ELEMENTS.has(name)) {
      el.removeChild(child)
      continue
    }
    sanitizeElement(child)
  }
}

function parsePositiveDimension(raw: string | null): number | null {
  if (!raw) return null
  const m = NUMERIC_DIM_RE.exec(raw)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Validates and sanitizes an SVG string into a base64 `data:image/svg+xml;base64,...` URL.
 * Rejects files over 32 KB, non-SVG XML, and strips executable elements/attributes.
 */
export function sanitizeSvgToDataUrl(svgText: string): string {
  const encoder = new TextEncoder()
  if (!svgText.trim()) {
    throw new Error('SVG file is empty.')
  }
  if (encoder.encode(svgText).byteLength > MAX_ICON_BYTES) {
    throw new Error('Icon SVG must be 32 KB or smaller.')
  }

  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('File is not valid SVG XML.')
  }

  const root = doc.documentElement
  const rootName = (root?.localName || root?.tagName || '').toLowerCase()
  if (!root || rootName !== 'svg') {
    throw new Error('SVG file must have an <svg> root element.')
  }

  sanitizeElement(root)

  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', SVG_NS)
  }

  if (!root.getAttribute('viewBox')) {
    const w = parsePositiveDimension(root.getAttribute('width'))
    const h = parsePositiveDimension(root.getAttribute('height'))
    if (w !== null && h !== null) {
      root.setAttribute('viewBox', `0 0 ${w} ${h}`)
    }
  }

  const serialized = new XMLSerializer().serializeToString(root)
  const bytes = encoder.encode(serialized)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) {
    throw new Error('Sanitized icon SVG must be 32 KB or smaller.')
  }

  return `${SVG_DATA_URL_PREFIX}${bytesToBase64(bytes)}`
}

let current: string | null = null
const listeners = new Set<() => void>()

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function updateFavicon(icon: string | null): void {
  if (typeof document === 'undefined') return
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.setAttribute('rel', 'icon')
    document.head?.appendChild(link)
  }
  link.setAttribute('type', 'image/svg+xml')
  link.setAttribute('href', icon ?? DEFAULT_FAVICON)
}

/** The custom SVG icon data URL currently applied, or null for the default Reindex mark. */
export const currentIcon = (): string | null => current

/** Subscribes a React component to the currently applied custom app icon. */
export function useAppIcon(): string | null {
  return useSyncExternalStore(subscribe, currentIcon, () => null)
}

export function applyIcon(icon: string | null): void {
  const next = isValidIconDataUrl(icon) ? icon : null
  const changed = current !== next
  current = next
  updateFavicon(next)
  if (changed) {
    for (const cb of listeners) cb()
  }
}

export function cacheIcon(icon: string | null): void {
  try {
    if (isValidIconDataUrl(icon)) localStorage.setItem(CACHE_KEY, icon)
    else localStorage.removeItem(CACHE_KEY)
  } catch {
    /* storage unavailable */
  }
}

/** Apply the cached custom icon at startup so the first paint and tab favicon do not flicker. */
export function applyCachedIcon(): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (isValidIconDataUrl(raw)) applyIcon(raw)
    else applyIcon(null)
  } catch {
    /* ignore */
  }
}
