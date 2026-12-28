import type { ActionResult, Operator, PageInput, Mouse, Picked, PickedAt } from '@pitter/browser'
import type {
  BrowserPageAction,
  BrowserMark,
  DesignSize,
  Measured,
  BrowserPickStep,
  BrowserPickAt,
  BrowserActivity,
  BrowserAsk,
  CliBrowserWait,
} from '@pitter/protocol'
export type Driver = {
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult>
  /** Measures the current screen. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured>
  /** Changes who is in control. */
  control(who: Operator): Promise<void>
  /** Input from a remote screen. */
  input(m: PageInput): void
  /** Lets the user pick one element. */
  pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined>
  stepOne(step: BrowserPickStep): Promise<Picked | undefined>
  mark(marks: BrowserMark[]): Promise<void>
  /** The element at the pressed spot on a remote screen, and the elements outside or inside it. */
  pickAt(at: BrowserPickAt): Promise<PickedAt | undefined>
  stepAt(step: BrowserPickStep): Promise<PickedAt | undefined>
  dispose(): void
  /** A dialog waiting for an answer. */
  readonly waitingDialog?: { type: string; message: string } | undefined
}
export type Run = { id: string; spaceId: string; end(): void }

export type Meta = { id: string; name: string; ticket?: string; me?: string }
/** A space where the user answered but no command is listening. handoff: finished controlling and gave it back, answer: answered a request. */
export type Resumed = Meta & { why: 'handoff' | 'answer' }
export type Space = Meta & {
  /** sized: the space or pages whose size this run changed. */
  run?: { id: string; stop: AbortController; sized?: string }
  /** Number of unfinished actions and the time of the last work. Used to tell which spaces are idle. */
  busy: number
  used: number
  /** New windows opened in this space so far. Included in the action result, then cleared. */
  popups: { opener: string; page: string }[]
  log: BrowserActivity[]
  state: 'agent' | 'waiting' | 'user'
  ask?: Ask
  /** The user's answer. Cleared once the agent has heard it. */
  answer?: CliBrowserWait['answer']
  denied?: BrowserAsk
  /** A space the agent left to the user when finishing. */
  kept?: true
  /** Who the pages are fitted for. When giving back, this changes before state. */
  operator: Operator
  /** Taken over from a remote screen. */
  remote?: true
  /** A request that was allowed and whose sign-in is being copied. */
  loginAccess?: boolean
  copying?: Ask
  /** Commands waiting for the state to change. */
  waiters: Set<() => void>
}
/** answer: gives the answer to the page that asked for permission. undefined if it ends without one. */
export type Ask = BrowserAsk & { answer?: (allow: boolean | undefined) => void }
export type Request<T = BrowserAsk> = T extends BrowserAsk ? Omit<T, 'id'> : never
