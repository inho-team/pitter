import { type MockChat } from '../mock-chat.js'
import { type PitterClient } from '../client.js'
import { createContext } from './context.js'
import { workspaceApi } from './workspace.js'
import { settingsApi } from './settings.js'
import { servicesApi } from './services.js'
import { plansApi } from './plans.js'
import { collaborationApi } from './collaboration.js'
import { hostsApi } from './hosts.js'
import { remoteApi } from './remote.js'
import { sender } from './send.js'

/** device=true면 등록한 폰처럼 보인다(?mock=1&device=1). */
export function createMockClient(device = false, chat?: MockChat): PitterClient {
  const ctx = createContext(device, chat)
  return {
    ...workspaceApi(ctx),
    ...settingsApi(ctx),
    ...servicesApi(ctx),
    ...plansApi(ctx),
    ...collaborationApi(ctx),
    ...hostsApi(ctx),
    send: sender(ctx),
    ...remoteApi(ctx),
  }
}
