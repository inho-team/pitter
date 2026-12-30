import type { AgentSummary } from '@pitter/protocol'
import { savedLaunch } from '../hosts/local-launch.js'
import { selectProfile } from '../hosts/local-provider-accounts.js'
import { profileHome, profileUnavailable, type ProfileRef } from '../hosts/local-profile-files.js'
import type { Store } from '../storage/store.js'
import type { LocalProvider } from './local-provider.js'
import type { Session } from './local-session-history.js'

type Options = { store: Store; dataDir?: string; providers: LocalProvider[] }
export type ProjectChoice = Choice & Pick<AgentSummary, 'hostId' | 'worktreeId'>
type Choice = Pick<AgentSummary, 'agent' | 'model' | 'effort'>
export const unavailable = 'This agent is not available on this device.'

function select({ store, dataDir, providers }: Options, id: string, old?: Session) {
  const provider = providers.find((p) => p.id === id)
  if (!provider) throw new Error(unavailable)
  // A missing profile on an existing checkpoint means the original CLI default.
  const profile = old ? old.profile : selectProfile(store, dataDir, id)
  const home = profileHome(dataDir, id, profile)
  home?.()
  return { provider, profile, home }
}

export async function availableProviders(options: Options, includeDisabled: boolean) {
  const { agents, defaultAgent } = savedLaunch(options.store)
  const available = await Promise.all(
    options.providers.map(async ({ id }) => {
      try {
        const { provider, home } = select(options, id)
        return (await provider.available(home)) ? [id] : []
      } catch {
        return []
      }
    }),
  )
  return available
    .flat()
    .filter((id) => includeDisabled || agents.find((a) => a.id === id)?.enabled !== false)
    .sort((a, b) => Number(b === defaultAgent) - Number(a === defaultAgent))
}

export async function providerModels(options: Options, agent: string) {
  try {
    const { provider, home } = select(options, agent)
    return (await provider.models?.(home)) ?? []
  } catch {
    return []
  }
}

async function checkModel({ provider, home }: ReturnType<typeof select>, { model, effort }: Choice) {
  if (model === undefined && effort === undefined) return
  const models = await provider.models?.(home).catch(() => [])
  const selected = models?.find((m) => (model === undefined ? m.isDefault : m.id === model))
  if (!selected || (effort !== undefined && !selected.efforts.some((e) => e.value === effort)))
    throw new Error(unavailable)
}

export function validateModel(options: Options, choice: Choice, old: Session) {
  return checkModel(select(options, choice.agent, old), choice)
}

export async function readyProvider(options: Options, choice: Choice, old?: Session) {
  const selected = select(options, choice.agent, old)
  const { provider, home } = selected
  if (!old) await checkModel(selected, choice)
  if (!(await provider.available(home).catch(() => false))) throw new Error(unavailable)
  return selected
}

export function confirmProfile(
  { store, dataDir }: Options,
  id: string,
  profile: ProfileRef | undefined,
  old?: Session,
) {
  if (old) {
    profileHome(dataDir, id, profile)?.()
    return
  }
  // Never submit to a different account if the settings changed during the availability check.
  const current = selectProfile(store, dataDir, id)
  if (current?.id !== profile?.id || current?.stamp !== profile?.stamp) profileUnavailable()
}

export class LocalCatalog {
  constructor(private readonly options: Options) {}
  available(includeDisabled = false) {
    return availableProviders(this.options, includeDisabled)
  }
  models(agent: string) {
    return providerModels(this.options, agent)
  }
  async terminal(choice: Choice, old?: Session) {
    if (savedLaunch(this.options.store).agents.find((a) => a.id === choice.agent)?.enabled === false)
      throw new Error(unavailable)
    const { profile } = await readyProvider(this.options, choice, old)
    confirmProfile(this.options, choice.agent, profile, old)
    return profile
  }
}
