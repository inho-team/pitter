import DOMPurify from 'dompurify'
import { useState } from 'react'
import { officeParts, requireSafe } from '@pitter/protocol/office-zip'
import { all, attr, relationships, useOffice, xml, type Parts } from './office.js'
import type { PreviewProps } from './types.js'
import { useI18n } from '../i18n/index.js'

type DocumentKind = 'docx' | 'pptx' | 'hwpx'

function imageData(data: Uint8Array, type: string) {
  let binary = ''
  for (let at = 0; at < data.length; at += 8192) binary += String.fromCharCode(...data.subarray(at, at + 8192))
  return 'data:image/' + type + ';base64,' + btoa(binary)
}

// Construct an inert subset from text and local raster images. Never serialize
// the original XML, relationship URLs, styles, fields or hyperlink targets.
function renderer(parts: Parts) {
  let imageBytes = 0,
    characters = 0,
    nodes = 0
  const tags = new Map([
    ['p', 'p'],
    ['tbl', 'table'],
    ['tr', 'tr'],
    ['tc', 'td'],
    ['sp', 'section'],
    ['br', 'br'],
    ['lineBreak', 'br'],
  ])
  function visit(node: Element, parent: HTMLElement, links: Map<string, string>, depth: number) {
    requireSafe(++nodes <= 300000 && depth < 100)
    const tag = node.localName
    if (tag === 't') {
      const value = node.textContent ?? ''
      requireSafe((characters += value.length) <= 4_000_000)
      parent.append(value)
      return
    }
    if (tag === 'blip' || tag === 'img') {
      const id = attr(node, 'embed') ?? attr(node, 'binaryItemIDRef')
      if (!id) return
      const file = links.get(id)
      const ext = file?.split('.').at(-1)?.toLowerCase()
      const data = file && parts.get(file)
      if (!data || !ext || !['jpeg', 'jpg', 'png', 'gif', 'webp'].includes(ext)) return
      requireSafe((imageBytes += data.length) <= 12 * 1024 * 1024)
      const image = document.createElement('img')
      image.src = imageData(data, ext === 'jpg' ? 'jpeg' : ext)
      parent.append(image)
      return
    }
    const html = tags.get(tag)
    const box = html ? document.createElement(html) : parent
    if (html) parent.append(box)
    for (const child of node.children) visit(child, box, links, depth + 1)
  }
  return (name: string, links = relationships(parts, name)) => {
    const root = document.createElement('div')
    visit(xml(parts, name).documentElement, root, links, 0)
    const clean = DOMPurify.sanitize(root.innerHTML, {
      ALLOWED_TAGS: ['p', 'section', 'br', 'table', 'tbody', 'tr', 'td', 'img'],
      ALLOWED_ATTR: ['src'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    })
    return (
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{font:16px/1.55 system-ui;margin:5%;overflow-wrap:anywhere;white-space:pre-wrap;background:white;color:#222}img{max-width:100%}table{border-collapse:collapse}td,section{border:1px solid #bbb;padding:6px}section{margin:8px 0}p{min-height:1em;margin:.35em 0}</style>` +
      clean
    )
  }
}

export async function pages(bytes: Uint8Array<ArrayBuffer>, kind: DocumentKind, signal: AbortSignal) {
  const parts = await officeParts(bytes, signal)
  const render = renderer(parts)
  if (kind === 'docx') return [render('word/document.xml')]
  if (kind === 'hwpx') {
    const sections = [...parts.keys()]
      .filter((k) => /^Contents\/section\d+\.xml$/.test(k))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    requireSafe(sections.length > 0 && sections.length <= 256)
    const links = new Map<string, string>()
    for (const name of parts.keys())
      if (name.startsWith('BinData/')) links.set(name.slice(8, name.lastIndexOf('.')), name)
    if (parts.has('Contents/content.hpf'))
      for (const item of all(xml(parts, 'Contents/content.hpf'), 'item')) {
        const href = attr(item, 'href')
        if (href?.startsWith('BinData/')) links.set(attr(item, 'id') ?? '', href)
      }
    return sections.map((name) => render(name, links))
  }
  const main = 'ppt/presentation.xml'
  const links = relationships(parts, main)
  const slides = all(xml(parts, main), 'sldId')
  requireSafe(slides.length > 0 && slides.length <= 512)
  const seen = new Set<string>()
  return slides.map((slide) => {
    const id = Array.from(slide.attributes).find((a) => a.localName === 'id' && a.namespaceURI)?.value
    const name = id && links.get(id)
    requireSafe(name && /^ppt\/slides\/slide\d+\.xml$/.test(name) && !seen.has(name))
    seen.add(name)
    return render(name)
  })
}

export function documentFrame(kind: DocumentKind) {
  const parse = (bytes: Uint8Array<ArrayBuffer>, _path: string, signal: AbortSignal) => pages(bytes, kind, signal)
  return function DocumentFrame(props: PreviewProps) {
    const { t } = useI18n()
    const frames = useOffice(props, parse)
    const [at, set] = useState(0)
    if (!frames) return <p>{t('preview.loading')}</p>
    return (
      <>
        <small>{t('preview.simplified')}</small>
        {frames.length > 1 && (
          <nav>
            <button disabled={!at} onClick={() => set(at - 1)}>
              {t('preview.previous')}
            </button>
            {at + 1} / {frames.length}
            <button disabled={at === frames.length - 1} onClick={() => set(at + 1)}>
              {t('preview.next')}
            </button>
          </nav>
        )}
        <iframe title={props.path} sandbox="" referrerPolicy="no-referrer" srcDoc={frames[at]} />
      </>
    )
  }
}
