import { parseHTML } from 'linkedom'
import { visualImage, type VisualFolder } from './local-visual-files.js'

const tags = new Set(
  'div p main section article aside header footer span b i strong em code pre small sup sub h1 h2 h3 h4 h5 h6 br hr ul ol li dl dt dd figure figcaption table caption colgroup col thead tbody tfoot tr td th details summary img a svg g path circle rect ellipse line polyline polygon text tspan'.split(
    ' ',
  ),
)
const attributes = new Set(
  'class id title role aria-label alt width height colspan rowspan scope open viewBox x y x1 x2 y1 y2 cx cy rx ry r d points transform fill stroke stroke-width stroke-linecap stroke-linejoin opacity font-size font-weight text-anchor'.split(
    ' ',
  ),
)
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function css(s: string) {
  return /[<>@\\]|\/\*|url\s*\(|image\s*\(|image-set\s*\(|src\s*\(/i.test(s) ? '' : s
}

// Serialize a static subset instead of passing provider markup to the frame.
// Keep the isolated frame policy even for a page containing no images.
export function visualDocument(root: VisualFolder, html: string, remaining: number) {
  if (html.includes('\0') || Buffer.byteLength(html) > 256 * 1024) throw new Error('Invalid HTML')
  const limit = remaining
  const { document } = parseHTML(html)
  const links = new Set<string>()
  let count = 0
  let images = 0
  function render(node: Node, depth: number): string {
    if (++count > 6000 || depth > 50) throw new Error('Too many elements')
    if (node.nodeType === 3) return escape(node.textContent ?? '')
    if (node.nodeType !== 1) return ''
    const element = node as Element
    const tag = element.localName.toLowerCase()
    if (tag === 'style') return '<style>' + css(element.textContent ?? '') + '</style>'
    const children = () => Array.from(element.childNodes, (n) => render(n, depth + 1)).join('')
    if (['head', 'html', 'body'].includes(tag)) return children()
    if (!tags.has(tag)) return ''
    let attrs = styles(element)
    if (tag === 'img') {
      if (++images > 12) throw new Error('Too many images')
      const data = visualImage(root, element.getAttribute('src') ?? '', remaining)
      remaining -= data.length
      if (remaining < 0) throw new Error('Images too large')
      return '<img' + attrs + ' src="' + data + '">'
    }
    if (tag === 'a') {
      const href = element.getAttribute('href') ?? ''
      if (/^https?:\/\/[^\s\\]{1,1990}$/i.test(href)) {
        const url = new URL(href).href
        links.add(url)
        attrs += ' href="' + escape(url) + '"'
      }
    }
    if (['hr', 'br', 'col'].includes(tag)) return '<' + tag + attrs + '>'
    return '<' + tag + attrs + '>' + children() + '</' + tag + '>'
  }
  const body = Array.from(document.childNodes, (node) => render(node, 0)).join('')
  if (!body.trim() || Buffer.byteLength(body) > limit) throw new Error('Invalid page')
  return { ok: true as const, html: body, isolated: true, links: [...links] }
}

function styles(element: Element) {
  let attrs = ''
  for (const { name, value } of Array.from(element.attributes)) {
    if (attributes.has(name) && css(value)) attrs += ' ' + name + '="' + escape(value) + '"'
    if (name === 'style') attrs += ' style="' + escape(css(value)) + '"'
  }
  return attrs
}
