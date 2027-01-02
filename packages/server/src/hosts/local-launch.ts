import { ENGINES } from '@pitter/protocol'
import type {
  LaunchState,
  LaunchEdit,
  LaunchDetails,
  LaunchDetailEdit,
  ChangeChatPermission,
  ChatPermissions,
  AgentModel,
} from '@pitter/protocol'
import type { LocalSessionPort } from './local-session-port.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import { sha256 } from '../projects/git-contents.js'
import { invalid } from './settings-error.js'

type Agent = LaunchState['agents'][number]
const key = 'localLaunch'
const nameOf = (id: string) => id.charAt(0).toUpperCase() + id.slice(1)
type Saved = Pick<LaunchState, 'agents' | 'defaultAgent'>
/** An agent is on without a saved choice. A choice that cannot be read keeps it off until the user turns it on. */
export function savedLaunch(store: Store): Saved {
  const saved = savedOr<Partial<Saved> | null>(store, key, { agents: [], defaultAgent: null }, null)
  if (!Array.isArray(saved?.agents) || !saved.agents.every((a) => typeof a?.id === 'string'))
    return {
      agents: ENGINES.map((id) => ({ id, name: nameOf(id), enabled: false, model: null, effort: null })),
      defaultAgent: null,
    }
  return {
    agents: saved.agents.map((a) => ({ ...a, enabled: a.enabled === true })),
    defaultAgent: saved.defaultAgent ?? null,
  }
}
function selected(models: AgentModel[], agent: Agent) {
  return models.find((m) => (agent.model ? m.id === agent.model : m.isDefault))
}
function updateAgent(agent: Agent, edit: LaunchEdit, models: AgentModel[]) {
  if (edit.kind === 'availability') {
    agent.enabled = edit.enabled
  } else if (edit.kind === 'model') {
    if (edit.model && !models.some((m) => m.id === edit.model)) invalid()
    agent.model = edit.model
    agent.effort = null
  } else if (edit.kind === 'effort') {
    if (edit.effort && !selected(models, agent)?.efforts.some((e) => e.value === edit.effort)) invalid()
    agent.effort = edit.effort
  } else invalid()
}
export function localLaunch(store: Store, sessions?: LocalSessionPort) {
  async function available() {
    const ids = (await sessions?.available(true)) ?? []
    return ids.map((id) => ({
      id,
      name: nameOf(id),
    }))
  }
  async function get(id?: string): Promise<LaunchState> {
    const entries = await available()
    if (id && !entries.some((a) => a.id === id)) invalid()
    const models = id ? ((await sessions?.models(id)) ?? []) : []
    const saved = savedLaunch(store)
    const agents = entries.map((a): Agent => ({
      ...a,
      enabled: true,
      model: null,
      effort: null,
      ...saved.agents.find((b) => b.id === a.id),
    }))
    const agent = agents.find((a) => a.id === id)
    if (agent) {
      const choices = selected(models, agent)?.efforts ?? []
      agent.menu = {
        source: 'device',
        models: models.map(({ id, label }) => ({ id, label })),
        options: choices.length ? [{ key: 'effort', route: 'chats', choices, current: agent.effort }] : [],
      }
    }
    return {
      agents,
      canChoose: agents.length > 0,
      defaultAgent: agents.find((a) => a.enabled && a.id === saved.defaultAgent)?.id ?? null,
    }
  }
  async function change(edit: LaunchEdit) {
    const entries = await available()
    const models = edit.kind === 'model' || edit.kind === 'effort' ? ((await sessions?.models(edit.agent)) ?? []) : []
    const saved = savedLaunch(store)
    const entry = entries.find((e) => e.id === edit.agent)
    if (edit.agent && !entry) invalid()
    const agent =
      saved.agents.find((a) => a.id === edit.agent) ?? (entry && { ...entry, enabled: true, model: null, effort: null })
    if (edit.kind === 'default') {
      if (agent && !agent.enabled) invalid()
      saved.defaultAgent = edit.agent
    } else {
      if (!agent) invalid()
      updateAgent(agent, edit, models)
      if (!agent.enabled && saved.defaultAgent === agent.id) saved.defaultAgent = null
      if (!saved.agents.includes(agent)) saved.agents.push(agent)
    }
    store.setSetting(key, saved)
    return get(edit.agent ?? undefined)
  }
  const chatPermissions = (): ChatPermissions => ({ kind: 'legacy', mode: 'ask' })
  async function details(agent: string): Promise<LaunchDetails> {
    if (!(await available()).some((a) => a.id === agent)) invalid()
    return {
      agent,
      revision: sha256(JSON.stringify([agent, 'ask'])),
      permissions: { base: 'ask', override: 'default', supported: ['ask'] },
    }
  }
  return {
    available,
    get,
    change,
    details,
    chatPermissions,
    changeChatPermission(edit: ChangeChatPermission) {
      if (edit.before !== 'ask' || edit.mode !== 'ask') invalid()
      return chatPermissions()
    },
    async changeDetails(edit: LaunchDetailEdit) {
      const current = await details(edit.agent)
      if (current.revision !== edit.revision || edit.kind !== 'agentPermission' || edit.choice !== 'default') invalid()
      return current
    },
  }
}
