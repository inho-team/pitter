import type { AgentState } from '@pitter/protocol'

// A title is a display hint only. Never persist it as an OSC report or authorize input from it.
function candidate(title: string) {
  const match = /^([⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✢✳✶✻✽])\s+(Claude Code|Codex)(?:$| [·|—-] .+$)/i.exec(title)
  const waiting = /^(Claude Code|Codex) (?:·|\||-) (?:Waiting for (?:approval|permission)|Approval required)$/i.exec(
    title,
  )
  const name = match?.[2] ?? waiting?.[1]
  if (name)
    return {
      app: name.toLowerCase() === 'codex' ? 'codex' : 'claude-code',
      state: waiting ? ('blocked' as const) : ('working' as const),
    }
  return undefined
}

export class TitleStatus {
  private timer?: NodeJS.Timeout
  private pending?: string
  current?: AgentState
  constructor(private changed: () => void) {}
  observe(title: string) {
    const hint = candidate(title)
    const key = hint && hint.app + hint.state
    if (key === this.pending) return
    this.reset()
    if (!hint || !key) return
    this.pending = key
    this.timer = setTimeout(() => {
      this.current = { ...hint, at: Date.now() }
      this.changed()
    }, 2000).unref()
  }
  reset() {
    clearTimeout(this.timer)
    delete this.pending
    if (this.current) {
      delete this.current
      this.changed()
    }
  }
}
