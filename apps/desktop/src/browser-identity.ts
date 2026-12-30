// Pitter site policy. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
import type { BrowserIdentity } from '@pitter/protocol'
import { release } from 'node:os'
type Brand = { brand: string; version: string }
export type UserAgent = {
  userAgent: string
  userAgentMetadata: {
    platform: string
    platformVersion: string
    architecture: string
    model: string
    mobile: boolean
    brands?: Brand[]
    fullVersionList?: Brand[]
    fullVersion?: string
  }
}

const rules = new Map([
  ['accounts.google.com', 'login'],
  ['accounts.youtube.com', 'login'],
  ['teams.microsoft.com', 'request'],
  ['teams.cloud.microsoft', 'request'],
  ['teams.live.com', 'request'],
  ['chase.com', 'all'],
  ['coupang.com', 'top'],
  ['danawa.com', 'top'],
  ['ssg.com', 'top'],
])
export const REWRITTEN = Array.from(rules.keys(), (name) => ['*://' + name + '/*', '*://*.' + name + '/*']).flat()
function policy(raw: string) {
  const url = URL.parse(raw)
  if (!url || !['http:', 'https:'].includes(url.protocol)) return
  const labels = url.hostname.replace(/\.$/, '').split('.')
  while (labels.length >= 2) {
    const rule = rules.get(labels.join('.'))
    if (rule) return rule
    labels.shift()
  }
}
export const withoutApp = (ua: string) => ua.replace(/(\(KHTML, like Gecko\))\s+.*?(?=Chrome\/\d)/, '$1 ')
export const withoutElectron = (ua: string) =>
  ua
    .split(' ')
    .filter((token) => !token.startsWith('Electron/'))
    .join(' ')
export const baseAgent = (ua: string, mode: BrowserIdentity) => (mode === 'native' ? ua : withoutElectron(ua))

export function headersFor(url: string, mainFrame: boolean, headers: Record<string, string>, ua: string) {
  const rule = policy(url)
  const keys = Object.keys(headers).filter((key) => /^user-agent$/i.test(key))
  if (!rule || (!mainFrame && rule === 'top') || !keys.length) return headers
  const current = headers[keys[0]!]!
  const replacement = rule === 'login' ? ua : withoutElectron(current)
  const out = { ...headers }
  if (rule === 'login' && current !== ua && current !== withoutElectron(ua)) {
    for (const key of Object.keys(out)) if (/^sec-ch-ua(?:-|$)/i.test(key)) delete out[key]
  }
  for (const key of keys) out[key] = replacement
  return out
}

export function pageAgent({
  url,
  mobile,
  mode,
  ua,
}: {
  url: string
  mobile: boolean
  mode: BrowserIdentity
  ua: string
}): UserAgent | undefined {
  const rule = policy(url)
  const phone = mobile && rule !== 'login'
  const fullVersion = ua.match(/Chrome\/([\d.]+)/)?.[1] ?? process.versions.chrome ?? '0.0.0.0'
  const major = fullVersion.split('.')[0]!
  const userAgent = phone
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/' +
      fullVersion +
      ' Mobile/15E148 Safari/604.1'
    : rule === 'login'
      ? ua
      : rule === 'top' || rule === 'all'
        ? withoutElectron(ua)
        : baseAgent(ua, mode)
  if (userAgent === baseAgent(ua, mode)) return
  const platform = phone
    ? 'iOS'
    : process.platform === 'darwin'
      ? 'macOS'
      : process.platform === 'win32'
        ? 'Windows'
        : 'Linux'
  const version = release().split(/[.-]/).slice(0, 3).join('.')
  const platformVersion = phone
    ? '17.0.0'
    : platform === 'macOS'
      ? Math.max(10, parseInt(version) - 9) + '.0.0'
      : version
  return {
    userAgent,
    userAgentMetadata: {
      platform,
      platformVersion,
      architecture: phone ? '' : process.arch.startsWith('arm') ? 'arm' : 'x86',
      model: phone ? 'iPhone' : '',
      mobile: phone,
      fullVersion,
      brands: [{ brand: 'Chromium', version: major }],
      fullVersionList: [{ brand: 'Chromium', version: fullVersion }],
    },
  }
}
