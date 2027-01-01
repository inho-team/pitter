import { posix, win32 } from 'node:path'
import { approvalRisk } from '@pitter/protocol'

type Decision = 'allow' | 'deny' | 'ask'
type Target = { platform: 'darwin' | 'win32' | 'linux' | 'posix'; caseSensitive?: boolean }
type Request = { action: string; file?: Target & { path: string } }
type Rule = { action: string; decision: Decision; path?: string }
export type Policy = readonly Rule[] | { mode: 'override' | 'fallback'; base: Policy; next: Policy }

const EXPLICIT_ALLOW_ONLY = new Set([
  'artifact.publish',
  'task.handoff',
  'external.write',
  'external.send',
  'file.external',
])
const files = new Set(['file.read', 'file.edit', 'file.external'])

function explicit(action: string) {
  if (EXPLICIT_ALLOW_ONLY.has(action)) return true
  // Unknown operations inherit the approval system's conservative default.
  const risk = approvalRisk(action)
  return action !== 'file.read' && (risk === 'external' || risk === 'irreversible')
}

/** Compare resolved host paths only. An exact match is not a sandbox or a symlink check. */
function pathKey(path: string, target: Target) {
  const windows = target.platform === 'win32'
  const paths = windows ? win32 : posix
  if (!paths.isAbsolute(path) || path.includes('\0')) return
  if (windows) {
    const name = path.replaceAll('/', '\\')
    if (!/^(?:[a-z]:\\|\\\\[^\\?.][^\\?]*\\[^\\]+(?:\\|$))/i.test(name)) return
    if (
      name.slice(2).includes(':') ||
      name.split('\\').some((part) => part !== '.' && part !== '..' && /[ .]$/.test(part))
    )
      return
  }
  const normalized = paths.normalize(path)
  const key =
    normalized.length > paths.parse(normalized).root.length && normalized.endsWith(paths.sep)
      ? normalized.slice(0, -1)
      : normalized
  const sensitive = target.caseSensitive ?? (!windows && target.platform !== 'darwin')
  return sensitive ? key : key.toLowerCase()
}

function match(rules: readonly Rule[], request: Request) {
  const { action, file } = request
  let result: Decision | undefined
  for (const rule of rules) {
    const exact = rule.action === action
    if (!exact && rule.action !== '*' && !(rule.action.endsWith('.*') && action.startsWith(rule.action.slice(0, -1))))
      continue
    if (rule.path !== undefined) {
      if (!file) continue
      const expected = pathKey(rule.path, file)
      if (expected === undefined) return 'deny'
      if (expected !== pathKey(file.path, file)) continue
    }
    if (rule.decision === 'allow' && !exact && explicit(action)) continue
    result = rule.decision
  }
  return result
}

/** The last matching rule wins. A layer with no match leaves the earlier decision intact. */
export function overridePolicy(base: Policy, next: Policy): Policy {
  return { mode: 'override', base, next }
}

/** Consult saved rules only for requests that still need a decision. */
export function fallbackPolicy(base: Policy, saved: Policy): Policy {
  return { mode: 'fallback', base, next: saved }
}

function resolve(policy: Policy, request: Request): Decision | undefined {
  if (!('mode' in policy)) return match(policy, request)
  const base = resolve(policy.base, request)
  if (policy.mode === 'fallback' && base !== undefined && base !== 'ask') return base
  return resolve(policy.next, request) ?? base
}

/** Pure rule evaluation. A decision never issues a grant or consumes a one-time approval. */
export function evaluatePolicy(policy: Policy, request: Request): Decision {
  if (!request.action || request.action.includes('*')) return 'deny'
  if (
    files.has(request.action) !== !!request.file ||
    (request.file && pathKey(request.file.path, request.file) === undefined)
  )
    return 'deny'
  return resolve(policy, request) ?? 'ask'
}
