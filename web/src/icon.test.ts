import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  applyCachedIcon,
  applyIcon,
  CACHE_KEY,
  cacheIcon,
  currentIcon,
  isValidIconDataUrl,
  MAX_ICON_BYTES,
  sanitizeSvgToDataUrl,
} from './icon'

// Minimal XML DOMParser / XMLSerializer stub for Vitest's node environment.
type MockAttr = { name: string; localName: string; namespaceURI: string | null; value: string }

class MockNode {
  nodeType: number
  constructor(nodeType: number) {
    this.nodeType = nodeType
  }
}

class MockText extends MockNode {
  data: string
  constructor(data: string) {
    super(3)
    this.data = data
  }
}

class MockPI extends MockNode {
  target: string
  data: string
  constructor(target: string, data: string) {
    super(7)
    this.target = target
    this.data = data
  }
}

class MockElement extends MockNode {
  tagName: string
  localName: string
  attributes: MockAttr[] = []
  childNodes: MockNode[] = []

  constructor(tagName: string) {
    super(1)
    this.tagName = tagName
    const idx = tagName.indexOf(':')
    this.localName = idx >= 0 ? tagName.slice(idx + 1) : tagName
  }

  getAttribute(name: string): string | null {
    const found = this.attributes.find((a) => a.name === name)
    return found ? found.value : null
  }

  setAttribute(name: string, value: string): void {
    const existing = this.attributes.find((a) => a.name === name)
    if (existing) {
      existing.value = value
      return
    }
    const idx = name.indexOf(':')
    const prefix = idx >= 0 ? name.slice(0, idx) : ''
    const localName = idx >= 0 ? name.slice(idx + 1) : name
    const namespaceURI = prefix === 'xlink' ? 'http://www.w3.org/1999/xlink' : null
    this.attributes.push({ name, localName, namespaceURI, value })
  }

  removeAttribute(name: string): void {
    this.attributes = this.attributes.filter((a) => a.name !== name)
  }

  removeAttributeNS(ns: string | null, localName: string): void {
    this.attributes = this.attributes.filter((a) => !(a.namespaceURI === ns && a.localName === localName))
  }

  appendChild(node: MockNode): void {
    this.childNodes.push(node)
  }

  removeChild(node: MockNode): void {
    this.childNodes = this.childNodes.filter((n) => n !== node)
  }
}

function parseMockXml(xml: string): { documentElement: MockElement | null; getElementsByTagName(n: string): MockElement[] } {
  const errDoc = () => {
    const errEl = new MockElement('parsererror')
    return {
      documentElement: errEl,
      getElementsByTagName: (name: string) => (name.toLowerCase() === 'parsererror' ? [errEl] : []),
    }
  }

  let i = 0
  const len = xml.length
  const skipWs = () => { while (i < len && /\s/.test(xml[i])) i++ }

  const parseAttrs = (): MockAttr[] | null => {
    const attrs: MockAttr[] = []
    while (i < len) {
      skipWs()
      if (i >= len || xml[i] === '>' || xml.startsWith('/>', i)) break
      const nameMatch = /^([A-Za-z_][\w:.-]*)\s*=\s*(["'])([\s\S]*?)\2/.exec(xml.slice(i))
      if (!nameMatch) return null
      const name = nameMatch[1]
      const value = nameMatch[3]
      const colon = name.indexOf(':')
      const prefix = colon >= 0 ? name.slice(0, colon) : ''
      const localName = colon >= 0 ? name.slice(colon + 1) : name
      const namespaceURI = prefix === 'xlink' ? 'http://www.w3.org/1999/xlink' : null
      attrs.push({ name, localName, namespaceURI, value })
      i += nameMatch[0].length
    }
    return attrs
  }

  // Skip optional prolog (<?xml ...?>, <!DOCTYPE ...>, comments, whitespace)
  while (i < len) {
    skipWs()
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2)
      if (end < 0) return errDoc()
      i = end + 2
    } else if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4)
      if (end < 0) return errDoc()
      i = end + 3
    } else if (xml.startsWith('<!DOCTYPE', i)) {
      const end = xml.indexOf('>', i + 9)
      if (end < 0) return errDoc()
      i = end + 1
    } else {
      break
    }
  }

  const stack: MockElement[] = []
  let root: MockElement | null = null

  while (i < len) {
    if (xml[i] === '<') {
      if (xml.startsWith('<!--', i)) {
        const end = xml.indexOf('-->', i + 4)
        if (end < 0) return errDoc()
        i = end + 3
        continue
      }
      if (xml.startsWith('<?', i)) {
        const end = xml.indexOf('?>', i + 2)
        if (end < 0) return errDoc()
        const body = xml.slice(i + 2, end).trim()
        const sp = body.search(/\s/)
        const pi = new MockPI(sp < 0 ? body : body.slice(0, sp), sp < 0 ? '' : body.slice(sp + 1))
        if (stack.length > 0) stack[stack.length - 1].appendChild(pi)
        i = end + 2
        continue
      }
      if (xml.startsWith('</', i)) {
        const closeMatch = /^<\/([A-Za-z_][\w:.-]*)\s*>/.exec(xml.slice(i))
        if (!closeMatch || stack.length === 0) return errDoc()
        const top = stack.pop()!
        if (top.tagName !== closeMatch[1]) return errDoc()
        i += closeMatch[0].length
        continue
      }
      const openMatch = /^<([A-Za-z_][\w:.-]*)/.exec(xml.slice(i))
      if (!openMatch) return errDoc()
      const el = new MockElement(openMatch[1])
      i += openMatch[0].length
      const attrs = parseAttrs()
      if (!attrs) return errDoc()
      el.attributes = attrs
      let selfClosing = false
      if (xml.startsWith('/>', i)) {
        selfClosing = true
        i += 2
      } else if (xml[i] === '>') {
        i += 1
      } else {
        return errDoc()
      }
      if (stack.length > 0) {
        stack[stack.length - 1].appendChild(el)
      } else {
        if (root) return errDoc()
        root = el
      }
      if (!selfClosing) stack.push(el)
    } else {
      const nextTag = xml.indexOf('<', i)
      const text = nextTag < 0 ? xml.slice(i) : xml.slice(i, nextTag)
      i = nextTag < 0 ? len : nextTag
      if (stack.length > 0) stack[stack.length - 1].appendChild(new MockText(text))
      else if (text.trim()) return errDoc()
    }
  }

  if (!root || stack.length > 0) return errDoc()
  return {
    documentElement: root,
    getElementsByTagName: (name: string) => {
      const out: MockElement[] = []
      const walk = (el: MockElement) => {
        if (el.localName.toLowerCase() === name.toLowerCase()) out.push(el)
        for (const c of el.childNodes) if (c instanceof MockElement) walk(c)
      }
      walk(root)
      return out
    },
  }
}

function serializeMockNode(node: MockNode): string {
  if (node instanceof MockText) return node.data
  if (node instanceof MockPI) return `<?${node.target} ${node.data}?>`
  if (node instanceof MockElement) {
    const attrs = node.attributes.map((a) => ` ${a.name}="${a.value}"`).join('')
    if (node.childNodes.length === 0) return `<${node.tagName}${attrs}/>`
    return `<${node.tagName}${attrs}>${node.childNodes.map(serializeMockNode).join('')}</${node.tagName}>`
  }
  return ''
}

function decodeDataUrl(url: string): string {
  const b64 = url.slice('data:image/svg+xml;base64,'.length)
  const bin = atob(b64)
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

beforeEach(() => {
  vi.stubGlobal('DOMParser', class {
    parseFromString(s: string) { return parseMockXml(s) }
  })
  vi.stubGlobal('XMLSerializer', class {
    serializeToString(node: MockNode) { return serializeMockNode(node) }
  })
})

afterEach(() => {
  applyIcon(null)
  vi.unstubAllGlobals()
})

describe('isValidIconDataUrl', () => {
  test('accepts valid base64 SVG data URLs', () => {
    const valid = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}`
    expect(isValidIconDataUrl(valid)).toBe(true)
  })

  test('rejects non-strings, wrong schemes, invalid base64, and oversized payloads', () => {
    expect(isValidIconDataUrl(null)).toBe(false)
    expect(isValidIconDataUrl(undefined)).toBe(false)
    expect(isValidIconDataUrl(42)).toBe(false)
    expect(isValidIconDataUrl('')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,')).toBe(false)
    expect(isValidIconDataUrl('data:image/png;base64,AAAA')).toBe(false)
    expect(isValidIconDataUrl('https://example.com/icon.svg')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,not base64!')).toBe(false)
    expect(isValidIconDataUrl('data:image/svg+xml;base64,AAA')).toBe(false)
    const tooBig = `data:image/svg+xml;base64,${'A'.repeat(Math.ceil((MAX_ICON_BYTES + 100) / 3) * 4)}`
    expect(isValidIconDataUrl(tooBig)).toBe(false)
  })
})

describe('sanitizeSvgToDataUrl', () => {
  test('ensures xmlns and synthesizes viewBox from numeric width/height', () => {
    const url = sanitizeSvgToDataUrl('<svg width="48px" height="24"><rect width="48" height="24"/></svg>')
    expect(isValidIconDataUrl(url)).toBe(true)
    const out = decodeDataUrl(url)
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(out).toContain('viewBox="0 0 48 24"')
  })

  test('preserves existing viewBox and ignores non-numeric dimensions', () => {
    const kept = decodeDataUrl(sanitizeSvgToDataUrl('<svg viewBox="0 0 10 10" width="100" height="100"/>'))
    expect(kept).toContain('viewBox="0 0 10 10"')

    const pct = decodeDataUrl(sanitizeSvgToDataUrl('<svg width="100%" height="100%"/>'))
    expect(pct).not.toContain('viewBox=')
  })

  test('strips disallowed elements, event handlers, external hrefs, and processing instructions', () => {
    const dirty = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24" onload="alert(1)">',
      '<?xml-stylesheet href="evil.css"?>',
      '<script>alert(1)</script>',
      '<foreignObject><div>bad</div></foreignObject>',
      '<iframe src="https://evil.example"/>',
      '<object data="x"/>',
      '<embed src="x"/>',
      '<applet/>',
      '<base href="https://evil.example/"/>',
      '<defs><linearGradient id="g"/></defs>',
      '<use href="#g" xlink:href="#g" onclick="x()"/>',
      '<a href="javascript:alert(1)" xlink:href="https://evil.example/x"><circle r="5" ONERROR="bad()"/></a>',
      '</svg>',
    ].join('')

    const url = sanitizeSvgToDataUrl(dirty)
    const out = decodeDataUrl(url)

    expect(out).not.toContain('<script')
    expect(out).not.toContain('<foreignObject')
    expect(out).not.toContain('<iframe')
    expect(out).not.toContain('<object')
    expect(out).not.toContain('<embed')
    expect(out).not.toContain('<applet')
    expect(out).not.toContain('<base')
    expect(out).not.toContain('xml-stylesheet')
    expect(out).not.toContain('<!DOCTYPE')
    expect(out).not.toContain('onload')
    expect(out).not.toContain('onclick')
    expect(out).not.toContain('ONERROR')
    expect(out).not.toContain('javascript:')
    expect(out).not.toContain('https://evil.example')
    expect(out).toContain('href="#g"')
    expect(out).toContain('xlink:href="#g"')
    expect(out).toContain('<circle r="5"/>')
  })

  test('safely base64-encodes multi-byte UTF-8 SVG content', () => {
    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 24 24"><title>アーカイブ 🎵</title></svg>')
    expect(isValidIconDataUrl(url)).toBe(true)
    expect(decodeDataUrl(url)).toContain('アーカイブ 🎵')
  })

  test('rejects empty, oversized, malformed, and non-svg XML', () => {
    expect(() => sanitizeSvgToDataUrl('')).toThrow()
    expect(() => sanitizeSvgToDataUrl('   ')).toThrow()
    expect(() => sanitizeSvgToDataUrl('<html><body/></html>')).toThrow(/<svg>/)
    expect(() => sanitizeSvgToDataUrl('<svg><unclosed></svg>')).toThrow(/valid SVG XML/)
    const huge = `<svg viewBox="0 0 1 1"><title>${'a'.repeat(MAX_ICON_BYTES)}</title></svg>`
    expect(() => sanitizeSvgToDataUrl(huge)).toThrow(/32 KB/)
  })
})

describe('icon store, favicon, and localStorage cache', () => {
  test('applyIcon updates currentIcon and document favicon, reverting on null', () => {
    const attrs = new Map<string, string>()
    const fakeLink = {
      setAttribute: (k: string, v: string) => { attrs.set(k, v) },
      getAttribute: (k: string) => attrs.get(k) ?? null,
    }
    vi.stubGlobal('document', {
      querySelector: () => fakeLink,
      createElement: () => fakeLink,
      head: { appendChild: vi.fn() },
    })

    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 24 24"><circle r="10"/></svg>')
    applyIcon(url)
    expect(currentIcon()).toBe(url)
    expect(attrs.get('href')).toBe(url)
    expect(attrs.get('type')).toBe('image/svg+xml')

    applyIcon(null)
    expect(currentIcon()).toBeNull()
    expect(attrs.get('href')).toBe('/favicon.svg')
    expect(attrs.get('type')).toBe('image/svg+xml')

    applyIcon('javascript:alert(1)')
    expect(currentIcon()).toBeNull()
    expect(attrs.get('href')).toBe('/favicon.svg')
  })

  test('cacheIcon and applyCachedIcon persist and restore valid icons via localStorage', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    })

    const url = sanitizeSvgToDataUrl('<svg viewBox="0 0 24 24"><rect width="24" height="24"/></svg>')
    cacheIcon(url)
    expect(store.get(CACHE_KEY)).toBe(url)

    applyIcon(null)
    expect(currentIcon()).toBeNull()

    applyCachedIcon()
    expect(currentIcon()).toBe(url)

    cacheIcon(null)
    expect(store.has(CACHE_KEY)).toBe(false)

    store.set(CACHE_KEY, 'not-a-valid-data-url')
    applyCachedIcon()
    expect(currentIcon()).toBeNull()
  })
})
