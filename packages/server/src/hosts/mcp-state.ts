import { homedir } from 'node:os'
import { createHmac, randomBytes } from 'node:crypto'
import type { McpState } from '@pitter/protocol'
import type { SecretBox } from '../shared/secret-box.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import { invalid } from './settings-error.js'

export type Preview = NonNullable<McpState['preview']>['servers'][number]
export type Entry = {
  id: string
  config: Preview
  agentsOff: string[]
  sharedProcess: boolean
  later: boolean
  exceptions: string[]
  plugin?: true
  catalogId?: string
  secrets?: Record<string, string>
  authRevision?: string
  oauth?: string
}
export type State = { items: Entry[]; allowed: string[] }
const key = 'localMcp'
const signingKey = randomBytes(32)
export const sign = (value: unknown) => createHmac('sha256', signingKey).update(JSON.stringify(value)).digest('hex')
/** Unreadable tool settings offer no tools, and the settings page stays open for adding them again. */
export function read(store: Store): State {
  const saved = savedOr<Partial<State> | null>(store, key, null, null)
  return {
    items: Array.isArray(saved?.items) ? saved.items : [],
    allowed: Array.isArray(saved?.allowed) ? saved.allowed : [],
  }
}
/** The servers an agent may use. One whose access settings are not valid is left out, because any guess could widen them. */
export const enabledEntries = (items: Entry[], agent: string, project: string | undefined) =>
  items.filter(
    (e) =>
      Array.isArray(e.agentsOff) &&
      Array.isArray(e.exceptions) &&
      typeof e.later === 'boolean' &&
      !e.agentsOff.includes(agent) &&
      (project ? e.later !== e.exceptions.includes(project) : e.later),
  )
const vaults = new WeakMap<Store, SecretBox>()
const homes = new WeakMap<Store, string>()
export function mcpHome(store: Store) {
  const home = homes.get(store)
  if (!home) invalid()
  return home
}
export function configureMcp(store: Store, box?: SecretBox, home = homedir()) {
  homes.set(store, home)
  if (box) vaults.set(store, box)
  else vaults.delete(store)
}
export async function seal(store: Store, text: string) {
  const box = vaults.get(store)
  if (!box) invalid()
  return (await box.seal(text)).toString('base64')
}
export async function open(store: Store, sealed: string) {
  const box = vaults.get(store)
  if (!box) invalid()
  return box.open(Buffer.from(sealed, 'base64'))
}
const watchers = new WeakMap<Store, Set<() => void>>()
export function watch(store: Store, changed: () => void) {
  const group = watchers.get(store) ?? new Set()
  watchers.set(store, group)
  group.add(changed)
  return () => group.delete(changed)
}
export function notify(store: Store) {
  for (const fn of watchers.get(store) ?? []) fn()
}
export function save(store: Store, state: State, before: string) {
  if (sign(read(store)) !== before) invalid()
  store.setSetting(key, state)
  notify(store)
}
export function target(state: State, op: { id: string; name: string }) {
  const item = state.items.find((e) => e.id === op.id && e.config.name === op.name)
  if (!item) invalid()
  return item
}

export const signature = (item: Entry) => sign({ ...item, oauth: !!item.oauth })

export function checkSecretKey(http: boolean, key: string) {
  if (http) {
    if (!/^(authorization|x-[a-z0-9-]+|api-key)$/i.test(key)) invalid()
  } else if (
    !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key) ||
    /^(PATH|HOME|NODE_OPTIONS|LD_.*|DYLD_.*|BASH_ENV|ENV|SYSTEMROOT|__proto__)$/i.test(key)
  )
    invalid()
}
