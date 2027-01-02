import { runWithMcp } from './mcp-bridge.js'
import { profileHome } from '../hosts/local-profile-files.js'
import { localQuotas, recordQuota } from '../hosts/local-quota.js'
import type { SlotService } from './slot-service.js'
import type { Session } from './local-session-history.js'
import type { LocalProvider } from './local-provider.js'
import type { ActiveTurn, TurnCheckpoint } from './local-turn.js'
import type { prepareFiles } from './local-session-files.js'
import type { Store } from '../storage/store.js'

type DispatchOptions = {
  store: Store
  dataDir?: string
  checkpoint?: TurnCheckpoint
  onQuota?: (host: string, readings: ReturnType<typeof localQuotas>) => void
}
export function dispatchTurn(
  options: DispatchOptions,
  provider: LocalProvider,
  active: ActiveTurn,
  initial: Session,
  files: ReturnType<typeof prepareFiles>,
  slot: ReturnType<SlotService['enter']>,
  text: string,
  current: () => Session,
  sessions: ReadonlyMap<string, Session>,
  save: (s: Session) => void,
) {
  const { sessionId, model, effort } = initial.summary
  const { signal } = active.controller
  const changed = 'This request has already ended or changed.'
  const running = () => {
    const s = current()
    if (s.phase !== 'running') throw new Error(changed)
    return s
  }
  const dispatch = (text: string) => {
    current()
    return runWithMcp(options.store, initial.summary.worktreeId, provider, {
      waitKey: slot.key,
      dataDir: options.dataDir,
      profile: profileHome(options.dataDir, provider.id, initial.profile),
      sessionId,
      model,
      effort,
      cwd: initial.cwd,
      text,
      files: files.paths,
      visualDir: files.visuals.path,
      signal,
      forceSignal: active.forceController.signal,
      providerId: initial.providerId,
      connected: (providerId) => active.connected(current(), providerId, sessions),
      started: (turnId) => active.started(current(), turnId),
      item: (item) => active.item(running(), item),
      question: (id, questions) => slot.wait('answer', active.question(running(), id, questions)),
      approve: (item, toolId) => slot.wait('approval', active.ask(running(), item), toolId),
      quota: (windows) => {
        const { agent, hostId } = current().summary
        active.quota = windows
        recordQuota(options.store, agent, windows, initial.profile)
        options.onQuota?.(hostId, localQuotas(options.store))
      },
      usage: (usage) => save({ ...running(), usage }),
    })
  }
  const { hostId, worktreeId } = initial.summary
  if (options.checkpoint)
    return options.checkpoint({ hostId, worktreeId, sessionId, turnId: initial.userId }, text, dispatch)
  return dispatch(text)
}
