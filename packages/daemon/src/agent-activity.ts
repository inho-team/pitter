import type { ProgramState } from '@pitter/protocol'
import type { AgentStatus } from './program-status.js'
import type { SavedSession } from './session-types.js'

/** How long a submitted prompt may go without the agent starting to work or asking something. */
export const PROMPT_START_MS = 5000

/**
 * What happened after a prompt was submitted. unknown: the agent does not report its status, so nothing can be told.
 * Neither stalled nor ended means that the input was lost.
 */
export type PromptStart = 'started' | 'stalled' | 'ended' | 'unknown'

/** Follows the status changes of the agent in one terminal. Sees every change, including ones too short to be listed. */
export class AgentActivity {
  private state: ProgramState | undefined
  /** Only the first status is not a change. It was restored from the records. */
  private restored = false
  /** The agent itself has worked since it last stopped, not only something under it. */
  private turn = false
  private conversation: string | undefined
  private starts = 0
  private over = false
  private readonly waiting = new Set<() => void>()

  constructor(private readonly saved: Pick<SavedSession, 'completionSeq' | 'resume'>) {
    saved.completionSeq ??= 0
  }

  observe(status: AgentStatus): void {
    if (this.over) return
    const before = this.state
    const state = (this.state = status.current?.state)
    if (this.restored && state !== before) {
      if (state === 'working' || state === 'blocked') this.starts++
      else if (before === 'working' && (state === 'idle' || state === 'done')) this.complete()
    }
    this.restored = true
    const turn = state === 'working' && (this.turn || status.working)
    if (turn && !this.turn) this.conversation = this.saved.resume?.[2]
    this.turn = turn
    for (const check of this.waiting) check()
  }

  /** A turn that began in another conversation did not end here. The first id of a new conversation can arrive mid-turn. */
  private complete(): void {
    const switched = this.conversation !== undefined && this.conversation !== this.saved.resume?.[2]
    if (this.turn && !switched) this.saved.completionSeq = (this.saved.completionSeq ?? 0) + 1
  }

  /** Call in the same turn as the submitting key, so that no change can be missed. */
  promptStart(ms = PROMPT_START_MS): Promise<PromptStart> {
    if (this.state === undefined) return Promise.resolve('unknown')
    const { starts } = this
    return new Promise((resolve) => {
      const finish = (result: PromptStart) => {
        clearTimeout(timer)
        this.waiting.delete(check)
        resolve(result)
      }
      const check = () => {
        if (this.starts !== starts) finish('started')
        else if (this.over) finish('ended')
      }
      const timer = setTimeout(() => finish('stalled'), ms)
      this.waiting.add(check)
      check()
    })
  }

  /** The terminal ended or is no longer followed. */
  end(): void {
    this.over = true
    for (const check of this.waiting) check()
  }
}
