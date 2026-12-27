import type { PitterState } from '../store-types.js'
import { useSyncExternalStore } from 'react'
import { type PitterClient } from '../client.js'
import type { StoreActions } from './actions.js'
import { createState } from './state.js'
import { createData } from './data.js'
import { createTools } from './tools.js'
import { connectEvents } from './events.js'
import { lifecycleActions } from './lifecycle.js'
import { workspaceActions } from './workspace.js'
import { panesActions } from './panes.js'
import { terminalActions } from './terminal.js'
import { tabsActions } from './tabs.js'
import { deviceActions } from './device.js'
import { assistantActions } from './assistant.js'
import { teamsActions } from './teams.js'
import { workflowActions } from './workflow.js'
import { ticketsActions } from './tickets.js'
import { agentsActions } from './agents.js'
import { streamActions } from './stream.js'
import { comparisonActions } from './compare.js'
import { sendActions } from './send.js'
import { conversationActions } from './conversation.js'
import { noticesActions } from './notices.js'

export function createPitterStore(client: PitterClient, storage?: Storage) {
  const state = createState(client, storage, () => tools.tabTools)
  const base = Object.assign(state, { actions: (): StoreActions => api })
  const data = Object.assign(base, createData(base))
  const tools = createTools(data)
  const context = Object.assign(data, tools)
  const ctx = Object.assign(context, { onMessage: connectEvents(context) })
  const api = {
    ...lifecycleActions(ctx),
    ...workspaceActions(ctx),
    ...panesActions(ctx),
    ...terminalActions(ctx),
    ...tabsActions(ctx),
    ...deviceActions(ctx),
    ...assistantActions(ctx),
    ...teamsActions(ctx),
    ...workflowActions(ctx),
    ...ticketsActions(ctx),
    ...agentsActions(ctx),
    ...streamActions(ctx),
    ...sendActions(ctx),
    ...comparisonActions(ctx),
    ...conversationActions(ctx),
    ...noticesActions(ctx),
  }
  return api
}
export type PitterStore = ReturnType<typeof createPitterStore>
export function usePitter<T>(store: PitterStore, pick: (s: PitterState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()))
}
