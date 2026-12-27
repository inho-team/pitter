import type { Session } from '@pitter/daemon/protocol'
import type { ProgramState } from '@pitter/protocol'
import type { Drafts } from '../shared/terminal-draft.js'
import { TERMINAL_PREFIX } from '../shared/terminal-id.js'

const DEPTH = 4
type Link = { parent: string; state: ProgramState | undefined; controller: AbortController }
const invalid = () =>
  new Error('Choose a running parent agent in this worktree without a cycle or more than four levels.')
const stateOf = (child: Session) => (child.alive ? child.agent?.state : child.exitCode ? 'error' : 'done')

/** One graph per daemon connection. Only local user actions can create links. */
export class ChildNotes {
  private readonly links = new Map<string, Link>()
  constructor(
    private readonly host: string,
    private readonly drafts: Drafts,
    private readonly write: (parent: string, text: string) => Promise<void>,
    private readonly changed: () => void,
  ) {}

  parent(child: string) {
    return this.links.get(child)?.parent
  }

  set(child: string, parent: string | null, sessions: readonly Session[]) {
    if (parent === null) return this.remove(child)
    const source = sessions.find((s) => s.id === child)
    const target = sessions.find((s) => s.id === parent)
    if (
      !source?.alive ||
      !source.worktreeId ||
      !target?.alive ||
      !target.agent ||
      source.worktreeId !== target.worktreeId
    )
      throw invalid()
    // Reparenting can make a descendant exceed the depth bound.
    for (const start of [...this.links.keys(), child]) {
      let id: string | undefined = start
      for (let level = 0; id !== undefined; level++) {
        if (level > DEPTH) throw invalid()
        id = id === child ? parent : this.parent(id)
      }
    }
    if (this.parent(child) === parent) return
    this.links.get(child)?.controller.abort()
    this.links.set(child, { parent, state: stateOf(source), controller: new AbortController() })
    this.changed()
  }

  update(sessions: readonly Session[]) {
    for (const [id, link] of this.links) {
      const child = sessions.find((s) => s.id === id)
      const parent = sessions.find((s) => s.id === link.parent)
      if (!child || !parent?.alive || !parent.agent || parent.worktreeId !== child.worktreeId) {
        this.remove(id)
        continue
      }
      const state = stateOf(child)
      if (state === link.state) continue
      link.state = state
      if (state !== 'blocked' && state !== 'error' && state !== 'done') continue
      // Do not copy untrusted terminal output, control characters or a submit key into the parent.
      const label = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
      const text = '[child ' + label + '] ' + state + ' '
      const target = TERMINAL_PREFIX + parent.id
      void this.drafts
        .send(
          this.host,
          target,
          true,
          link.controller.signal,
          async () => {},
          async () => {
            link.controller.signal.throwIfAborted()
            await this.write(target, text)
          },
        )
        // A busy draft, unlink or disconnect cancels delivery. Never retry an uncertain write.
        .catch(() => undefined)
    }
  }

  clear() {
    for (const id of this.links.keys()) this.remove(id)
  }
  private remove(child: string) {
    this.links.get(child)?.controller.abort()
    if (this.links.delete(child)) this.changed()
  }
}
