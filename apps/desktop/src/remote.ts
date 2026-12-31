import { readFileSync } from 'node:fs'
import { writeJsonAtomic } from './atomic-json.js'
import { pathToFileURL } from 'node:url'

/** Windows toasts appear only if this equals the AUMID of the Start menu shortcut (electron-builder appId). */
export const WINDOWS_APP_ID = 'dev.pitter.desktop'

function preference(file: string): boolean | undefined {
  try {
    const { remote } = JSON.parse(readFileSync(file, 'utf8'))
    return typeof remote === 'boolean' ? remote : undefined
  } catch {
    return undefined
  }
}

export function isRemoteMode(platform: string, env: NodeJS.ProcessEnv, file: string): boolean {
  if (env.PITTER_REMOTE === '0') return false
  if (env.PITTER_REMOTE === '1' || env.PITTER_REMOTE_URL) return true
  // Windows releases before local hosting saved only the address.
  return preference(file) ?? (platform === 'win32' && !!loadRemote(file))
}

/** Turns the Pitter address typed by the user into an origin. https only; http only for localhost in tests. */
export function normalizeServerUrl(input: string): { url: string; pairCode?: string } | { error: string } {
  const raw = input.trim()
  if (!raw) return { error: 'empty' }
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return { error: 'invalid' }
  }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
  if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) {
    if (!u.hostname || /\s/.test(raw)) return { error: 'invalid' }
    // If a registration link (/pair?code=…) was pasted, keep the code to fill in the registration screen.
    const code = u.pathname === '/pair' ? u.searchParams.get('code') : null
    return code && /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? { url: u.origin, pairCode: code } : { url: u.origin }
  }
  return { error: 'https' }
}

export function loadRemote(file: string): string | undefined {
  try {
    const v = (JSON.parse(readFileSync(file, 'utf8')) as { url?: unknown }).url
    if (typeof v !== 'string') return undefined
    const n = normalizeServerUrl(v)
    return 'url' in n ? n.url : undefined
  } catch {
    return undefined
  }
}

export function saveRemote(file: string, url: string | undefined, remote = preference(file)): void {
  writeJsonAtomic(file, { url, remote })
}

/** Whether the address has exactly the same origin (a prefix comparison would also pass mac.ts.net.evil.com). */
export function sameOrigin(url: string | undefined, origin: string): boolean {
  if (!url) return false
  try {
    return new URL(url).origin === new URL(origin).origin
  } catch {
    return false
  }
}

/** Whether the address is that file in the app (ignoring the query). */
export function isFileOf(url: string | undefined, page: string): boolean {
  if (!url) return false
  try {
    const a = new URL(url)
    const b = new URL(page)
    return a.protocol === 'file:' && b.protocol === 'file:' && a.pathname === b.pathname
  } catch {
    return false
  }
}

/** The address of a page file inside the app, with its query. */
export function pageUrl(file: string, query: Record<string, string> = {}): string {
  const u = pathToFileURL(file)
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v)
  return u.toString()
}
