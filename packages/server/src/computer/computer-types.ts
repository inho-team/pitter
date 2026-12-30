import type { ComputerAppRef, ComputerAsk } from '@pitter/protocol'
import type { At } from '../callers/cli-caller.js'
import type { OrcaConnection, OrcaComputer } from './computer-target.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { ComputerLinks } from './computer-links.js'
import type { Grant, ReviewAction } from './computer-approval.js'
export type Chat = { hostId: string; sessionId: string }
export type Outcome = 'allowed' | 'denied' | 'gone'
export type Pending = {
  ask: ComputerAsk
  key: string
  made: number
  launch?: string
  /** front: the action to allow. */
  front?: { grant: Grant; print: string }
  outcome?: Outcome
  waiters: Set<() => void>
}
export type Denied = Pick<Grant, 'access' | 'id' | 'key' | 'chat' | 'at' | 'app' | 'launch'>
/** The pids if the app is running, or the value to launch it with if not. */
export type Found = { app: ComputerAppRef; pids: number[]; launch?: string }
export type Work = {
  native: boolean
  chat: Chat
  at: At
  conn: OrcaConnection
  platform: string
  found: Found
  key: string
}

export type ComputerGuard = {
  confirm?(action: 'stop' | 'resume'): Promise<boolean>
  state(): 'armed' | 'unarmed' | 'secure'
  watch(stop: () => void): () => void
}
export type ComputerControlOptions = {
  approvals: ReviewAction
  guard?: ComputerGuard | undefined
  links: ComputerLinks
  lookup: Pick<CliLookup, 'pick'>
  computer: OrcaComputer
  /** Session ID sent by the command → the ID shown in the list. */
  root(hostId: string, me: string): Promise<string>
  chats: { has(hostId: string, sessionId: string): boolean; ready(hostId: string): boolean }
  tell(chat: Chat, text: string): Promise<void>
  log(line: string): void
  now?: () => number
  pollMs?: number
}
