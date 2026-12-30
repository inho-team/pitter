import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { ToolChange, ToolData } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { sha256 } from '../projects/git-contents.js'
import { configuredProfiles, pinProfile, profileUnavailable } from './local-profile-files.js'
import { invalid } from './settings-error.js'

type Page = Extract<ToolData, { page: 'providers' }>
type Provider = Page['items'][number]['provider']
type Change = Extract<ToolChange, { kind: 'moveProvider' | 'pauseProvider' }>
const providers = ['claude', 'codex', 'opencode', 'devin'] as const
const names = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', devin: 'Devin' }
const profile = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  label: z.string().optional(),
  active: z.boolean(),
})
type Profile = z.infer<typeof profile>
type State = { managed?: boolean; profiles?: Profile[]; order: string[]; paused: string[]; revision: string }
const key = (provider: Provider) => 'providerAccounts.' + provider
const read = (store: Store, provider: Provider) =>
  store.getSetting<State>(key(provider), { order: [], paused: [], revision: '' })

function publicName(label: string | undefined, id: string) {
  const name = label?.trim()
  if (!name || !/^[\p{L}\p{N} _.-]{1,64}$/u.test(name) || name.includes(id)) return
  return name
}

// Called by the local profile manager with its complete native account list.
// No credential, e-mail, home directory or command is part of this contract.
export function setProviderProfiles(store: Store, provider: Provider, entries: Profile[], managed = false) {
  const parsed = z.array(profile).safeParse(entries)
  if (!parsed.success || !providers.includes(provider)) invalid()
  const rows = parsed.data
  const ids = new Set(rows.map((p) => p.id))
  if (ids.size !== rows.length || ids.has('default') || rows.filter((p) => p.active).length > 1) invalid()
  const profiles = rows.map(({ id, active, label }) => ({ id, active, label: publicName(label, id) }))
  store.transaction(() => {
    const before = read(store, provider)
    if (!!before.managed === managed && JSON.stringify(before.profiles) === JSON.stringify(profiles)) return
    const order = before.order.filter((id) => ids.has(id))
    const paused = before.paused.filter((id) => ids.has(id))
    store.setSetting(key(provider), { order, paused, profiles, managed, revision: randomUUID() })
  })
}

function ordered(state: State, installed: boolean) {
  const rows = state.profiles ?? (installed ? [{ id: 'default', active: true }] : [])
  const byId = new Map(rows.map((p, i) => [p.id, { ...p, number: i + 1 }]))
  const ids = new Set([...state.order, ...byId.keys()])
  return [...ids].flatMap((id) => byId.get(id) ?? [])
}

// New chats use this order. Existing chats keep their original profile, even when paused.
export function switchCandidates(store: Store, provider: Provider) {
  const state = read(store, provider)
  return ordered(state, false)
    .filter((p) => !p.active && !state.paused.includes(p.id))
    .map((p) => p.id)
}

function inventory(store: Store, installed: string[]): Page {
  const items = providers.flatMap((provider) => {
    const state = read(store, provider)
    const profiles = ordered(state, installed.includes(provider))
    const version = sha256(JSON.stringify([provider, profiles, state]))
    const movable = provider === 'claude' || provider === 'codex'
    return profiles.map((p, index) => ({
      provider,
      id: sha256(JSON.stringify([provider, p.id])),
      version,
      name: p.label ?? names[provider] + (profiles.length > 1 ? ' ' + p.number : ''),
      active: p.active,
      paused: state.paused.includes(p.id),
      canPause: true,
      up: movable && index > 0,
      down: movable && index + 1 < profiles.length,
    }))
  })
  return { page: 'providers', items }
}

export function providerAccounts(store: Store, installed: string[], edit?: Change) {
  if (edit)
    store.transaction(() => {
      const { items } = inventory(store, installed)
      const item = items.find((p) => p.id === edit.id && p.version === edit.version)
      if (!item) invalid()
      const { provider } = item
      const index = items.filter((p) => p.provider === provider).indexOf(item)
      const state = read(store, provider)
      const order = ordered(state, installed.includes(provider)).map((p) => p.id)
      const id = order[index]!
      if (edit.kind === 'pauseProvider') {
        if (!item.canPause || item.paused === edit.paused) invalid()
        state.paused = edit.paused ? state.paused.concat(id) : state.paused.filter((x) => x !== id)
      } else {
        if (!item[edit.direction]) invalid()
        const next = index + (edit.direction === 'up' ? -1 : 1)
        order[index] = order[next]!
        order[next] = id
        state.order = order
      }
      store.setSetting(key(provider), { ...state, revision: randomUUID() })
    })
  return inventory(store, installed)
}

// Removing a configured file is not permission to silently resume using the default account.
export function selectProfile(store: Store, dataDir: string | undefined, engine: string) {
  if (engine !== 'codex' && engine !== 'claude') return
  const rows = dataDir ? configuredProfiles(dataDir, engine) : undefined
  const state = read(store, engine)
  if (!rows && state.managed) profileUnavailable()
  if (!rows?.length) {
    if (state.managed) store.setSetting(key(engine), { order: [], paused: [], revision: randomUUID() })
    return
  }
  setProviderProfiles(
    store,
    engine,
    rows.map((row) => ({ ...row, active: false })),
    true,
  )
  const first = switchCandidates(store, engine)[0]
  if (!first || !dataDir) profileUnavailable()
  return pinProfile(dataDir, engine, first)
}
