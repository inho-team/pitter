import type { DesktopOptions, ReleaseNote } from '@pitter/protocol'
import { releaseText } from './update-signature.js'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

// Public distribution repository. It stays readable without signing in when the source repository is private.
const updateRepository = 'inho-team/pitter-releases'
export const releases = `https://github.com/${updateRepository}/releases`
type Track = DesktopOptions['updateTrack']
export const feed = `https://api.github.com/repos/${updateRepository}/releases?per_page=100`
export function rosetta(platform: string, translated: boolean) {
  return platform === 'darwin' && translated
}

export function parseVersion(s: string) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-nightly\.(0|[1-9]\d*))?$/.exec(s)
  if (!match) throw Error('Invalid version')
  const parts = match.slice(1, 4).map(Number)
  if (match[4]) parts.push(Number(match[4]))
  if (!parts.every(Number.isSafeInteger)) throw Error('Invalid version')
  if (!match[4]) parts.push(Infinity)
  return parts
}
export function compare(a: string, b: string) {
  const left = parseVersion(a),
    right = parseVersion(b)
  return left.map((n, i) => n - right[i]!).find((n) => n) ?? 0
}
export type Release = {
  tag_name: string
  draft: boolean
  prerelease: boolean
  name?: string | null
  body?: string | null
  published_at?: string
  assets: { name: string; state: string; digest: string; browser_download_url: string }[]
}
function matches(data: Release, track: Track) {
  if (data.draft !== false || data.prerelease !== (track === 'nightly') || !data.tag_name.startsWith('v')) return false
  try {
    return Number.isFinite(parseVersion(data.tag_name.slice(1))[3]) === data.prerelease
  } catch {
    return false
  }
}

export function updateFor(
  data: Release,
  current: string,
  platform: string,
  arch: string,
  track: Track = 'stable',
  translated = false,
) {
  if (!matches(data, track)) throw Error('Invalid release')
  const next = data.tag_name.slice(1)
  if (compare(next, current) <= 0) return null
  const target = rosetta(platform, translated) ? 'arm64' : arch
  const name =
    platform === 'darwin' && (target === 'arm64' || target === 'x64')
      ? 'pitter-mac-' + target + '.dmg'
      : platform === 'win32' && target === 'x64'
        ? 'pitter-win-x64.exe'
        : undefined
  const asset = data.assets.find((a) => a.name === name && a.state === 'uploaded')
  const url = releases + '/download/' + data.tag_name + '/' + name
  if (!name || !asset || asset.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(asset.digest))
    throw Error('Invalid asset')
  return { next, name, url, digest: asset.digest }
}

export function preview(list: Release[], current: string, track: Track) {
  const newer = list
    .filter((r) => matches(r, track) && compare(r.tag_name.slice(1), current) > 0)
    .sort((a, b) => compare(b.tag_name.slice(1), a.tag_name.slice(1)))
  const notes: ReleaseNote[] = newer.map((r) => ({
    version: r.tag_name.slice(1),
    name: typeof r.name === 'string' ? r.name : '',
    body: typeof r.body === 'string' ? releaseText(r.body) : '',
    published: typeof r.published_at === 'string' ? r.published_at : '',
  }))
  return { release: newer[0], notes }
}
export async function verifyDownload(path: string, digest: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if ('sha256:' + hash.digest('hex') !== digest) throw Error('Checksum mismatch')
}

// Limit background checks to one request per tick. For very old installations,
// continue through older pages on the next tick. A manual check starts fresh.
export function releaseHistory() {
  let pending: Release[] = []
  let page = 1
  return async (current: string, track: Track, manual: boolean) => {
    if (manual) {
      pending = []
      page = 1
    }
    const signal = AbortSignal.timeout(15000)
    for (;;) {
      const response = await fetch(page === 1 ? feed : feed + '&page=' + page, {
        redirect: 'error',
        signal,
        headers: { 'User-Agent': 'pitter-desktop' },
      })
      if (!response.ok) throw Error('Release unavailable')
      const batch: Release[] = await response.json()
      if (!Array.isArray(batch)) throw Error('Invalid feed')
      pending.push(...batch)
      if (!response.headers.get('link')?.includes('rel="next"') || batch.some((r) => r.tag_name === 'v' + current)) {
        const rows = Array.from(new Map(pending.map((r) => [r.tag_name, r])).values())
        pending = []
        page = 1
        return preview(rows, current, track)
      }
      page++
      if (!manual) return undefined
    }
  }
}
