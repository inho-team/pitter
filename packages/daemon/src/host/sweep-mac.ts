import { execFile } from 'node:child_process'
import { z } from 'zod'
import { macSweepProbe } from './sweep-mac-probe.js'
import type { SweepProcess } from './sweep-types.js'

const positiveInteger = z.number().int().positive()
const pid = positiveInteger.max(0x7fffffff)
const nonnegativeInteger = z.number().int().nonnegative()
const row = z.strictObject({
  pid,
  ppid: nonnegativeInteger.max(0x7fffffff),
  started: nonnegativeInteger,
  identity: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .optional(),
  runtime: z.boolean(),
  protected: z.boolean(),
  scopeIndex: nonnegativeInteger.optional(),
})
const rows = z.array(row)
type MacRow = z.infer<typeof row>

type Request =
  | { mode: 'stamp' }
  | { mode: 'snapshot'; scopes: string[]; oldest: number }
  | { mode: 'same'; scopes: string[]; pid: number }

const identityByProcess = new WeakMap<SweepProcess, string>()

function queryMac<T>(request: Request, schema: z.ZodType<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      '/usr/bin/ruby',
      ['--disable-gems', '-e', macSweepProbe],
      { env: {}, timeout: 1500, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve(undefined)
        try {
          resolve(schema.safeParse(JSON.parse(stdout)).data)
        } catch {
          resolve(undefined)
        }
      },
    )
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(JSON.stringify(request))
  })
}

export function macStamp(): Promise<number | undefined> {
  return queryMac({ mode: 'stamp' }, positiveInteger)
}

function toSweepProcess(item: MacRow, scopes: string[]): SweepProcess {
  const { pid, ppid, started, identity, runtime, scopeIndex } = item
  const scope = scopeIndex === undefined ? undefined : scopes[scopeIndex]
  const candidate = { pid, ppid, started, runtime }
  if (item.protected || runtime || !identity || !started || (scopeIndex !== undefined && !scope)) {
    return { ...candidate, protected: true }
  }
  const process = scope ? { ...candidate, scope } : candidate
  identityByProcess.set(process, identity)
  return process
}

export async function macSnapshot(scopes: ReadonlySet<string>, oldest: number): Promise<SweepProcess[]> {
  if (!scopes.size || !positiveInteger.safeParse(oldest).success) return []
  const requested = [...scopes]
  const snapshot = await queryMac({ mode: 'snapshot', scopes: requested, oldest }, rows)
  return snapshot?.map((item) => toSweepProcess(item, requested)) ?? []
}

export async function sameMacProcess(candidate: SweepProcess): Promise<boolean> {
  const identity = identityByProcess.get(candidate)
  if (!identity || candidate.runtime || candidate.protected) return false
  const scopes = candidate.scope ? [candidate.scope] : []
  const current = await queryMac({ mode: 'same', scopes, pid: candidate.pid }, row)
  if (!current || current.identity !== identity || current.runtime || current.protected) return false
  if (current.pid !== candidate.pid || current.ppid !== candidate.ppid || current.started !== candidate.started) {
    return false
  }
  return current.scopeIndex === (candidate.scope ? 0 : undefined)
}
