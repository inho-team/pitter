import { type DesktopBrowserHost, type HostOptions, type HostState, type HostRuntime } from './contracts.js'

import { createState } from './state.js'
import { createPrompts } from './prompts.js'
import { createPlacement } from './placement.js'
import { createPermissions } from './permissions.js'
import { createSessions } from './sessions.js'
import { createRoutes } from './routes.js'
import { createLogins } from './logins.js'
import { createPageViews } from './extensions.js'
import { createWatch } from './watch.js'
import { createInput } from './input.js'
import { createLifecycle } from './lifecycle.js'
import { createNavigation } from './navigation.js'
import { createControl } from './control.js'
import { createInspect } from './inspect.js'
export function createBrowserHost(opts: HostOptions): DesktopBrowserHost {
  const state: HostState = { opts, events: undefined, stage: undefined, downloadSeq: 0 }
  // 이벤트가 발생하는 시점에 다른 기능을 조회한다.
  const host = (): HostRuntime => runtime
  const runtime: HostRuntime = {
    ...createState(state),
    ...createPrompts(state, host),
    ...createPlacement(state, host),
    ...createPermissions(state, host),
    ...createSessions(state, host),
    ...createRoutes(state, host),
    ...createLogins(state, host),
    ...createPageViews(state, host),
    ...createWatch(state, host),
    ...createInput(state, host),
    ...createLifecycle(state, host),
  }
  return { ...createNavigation(state, runtime), ...createControl(state, runtime), ...createInspect(state, runtime) }
}
