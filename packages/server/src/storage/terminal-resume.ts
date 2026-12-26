import { ResumeArgv } from '@pitter/protocol'
import * as z from 'zod'
import type { Store } from './store.js'

const key = 'terminalResume'
const Record = z.object({ hostId: z.string(), terminalId: z.string(), worktreeId: z.string(), argv: ResumeArgv })
export function savedResumes(store?: Store) {
  const raw = store?.getSetting<unknown>(key, [])
  return Array.isArray(raw) ? raw.flatMap((row) => Record.safeParse(row).data ?? []) : []
}

export function saveResume(store: Store, { hostId, terminalId, worktreeId, argv }: z.infer<typeof Record>) {
  const rows = savedResumes(store).filter((r) => r.hostId !== hostId || r.terminalId !== terminalId)
  store.setSetting(key, [{ hostId, terminalId, worktreeId, argv }, ...rows].slice(0, 1000))
}
