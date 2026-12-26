import { type MockChat } from '../mock-chat.js'
import { createCatalog } from './catalog.js'
import { createLaunch } from './launch.js'
import { createSessions } from './sessions.js'
import { createRuntime } from './runtime.js'

export function createContext(device: boolean, chat?: MockChat) {
  const base = { device, chat, ...createCatalog(), ...createLaunch() }
  const state = createSessions(base)
  const ctx = Object.assign(state, base)
  return Object.assign(createRuntime(ctx), ctx)
}
export type MockContext = ReturnType<typeof createContext>
