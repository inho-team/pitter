import { useEffect, useState } from 'react'
import { OFFICE_LIMIT } from '@pitter/protocol'
import { officeParts, requireSafe } from '@pitter/protocol/office-zip'
import type { PreviewProps } from './types.js'

export type Parts = Awaited<ReturnType<typeof officeParts>>
export function useOffice<T>(
  { grant, path, fail }: PreviewProps,
  parse: (data: Uint8Array<ArrayBuffer>, path: string, signal: AbortSignal) => Promise<T>,
) {
  const [result, set] = useState<T>()
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function load() {
      requireSafe(grant.size <= OFFICE_LIMIT)
      const response = await fetch(grant.url, { signal, redirect: 'error', referrerPolicy: 'no-referrer' })
      requireSafe(response.ok && response.body && Number(response.headers.get('content-length')) === grant.size)
      const reader = response.body.getReader()
      const bytes = new Uint8Array(grant.size)
      let at = 0
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          bytes.set(value, at)
          at += value.length
        }
      } finally {
        await reader.cancel()
      }
      requireSafe(at === grant.size)
      const parsed = await parse(bytes, path, signal)
      if (!signal.aborted) set(parsed)
    }
    void load().catch(() => {
      if (!signal.aborted) fail()
    })
    return () => controller.abort()
  }, [grant, path, parse, fail])
  return result
}

export function xml(parts: Parts, name: string) {
  const bytes = parts.get(name)
  requireSafe(bytes)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  requireSafe(!/<!\s*(?:DOCTYPE|ENTITY)|\0|<\?xml-stylesheet/i.test(text))
  let depth = 0,
    count = 0
  requireSafe(!/<[^<>]*</.test(text))
  for (const tag of text.matchAll(/<[^<>]*>/g)) {
    requireSafe(++count <= 350000)
    if (tag[0].startsWith('</')) depth--
    else if (!tag[0].endsWith('/>') && !/^<[?!]/.test(tag[0])) depth++
    requireSafe(depth <= 100 && depth >= 0)
  }
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  requireSafe(!doc.doctype && !doc.querySelector('parsererror'))
  return doc
}
export const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name))
export const attr = (node: Element, name: string) =>
  Array.from(node.attributes).find((a) => a.localName === name)?.value
export function relationships(parts: Parts, name: string) {
  const map = new Map<string, string>()
  const base = name.slice(0, name.lastIndexOf('/') + 1)
  const rel = base + '_rels/' + name.slice(base.length) + '.rels'
  if (parts.has(rel))
    for (const r of all(xml(parts, rel), 'Relationship')) {
      const target = r.getAttribute('Target')
      if (!target || r.getAttribute('TargetMode') === 'External' || /[:\\?#]/.test(target) || target.startsWith('//'))
        continue
      const url = new URL(target, 'https://internal.invalid/' + name)
      if (url.origin === 'https://internal.invalid') map.set(r.getAttribute('Id') ?? '', url.pathname.slice(1))
    }
  return map
}
