import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import * as z from 'zod'
import { ProjectAccount, type ProjectIntegrations } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

type Inventory = NonNullable<ProjectIntegrations['accounts']>
export class SignInRequired extends Error {}
function invalid(): never {
  throw new SignInRequired('Check your GitHub account and try again.')
}
export type GitHubApi = (path: string, update?: { sha: string; force: false }) => Promise<unknown>
export class MissingReference extends Error {}

async function gh(args: string[], env: NodeJS.ProcessEnv = process.env) {
  try {
    const { stdout } = await promisify(execFile)('gh', args, {
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      env: { ...env, GH_PROMPT_DISABLED: '1' },
    })
    return stdout
  } catch (error) {
    if (
      args[0] === 'api' &&
      args[3]?.includes('/git/ref/heads/') &&
      error instanceof Error &&
      'stderr' in error &&
      typeof error.stderr === 'string' &&
      error.stderr.includes('(HTTP 404)')
    )
      throw new MissingReference()
    invalid()
  }
}

const entry = z.object({
  state: z.string(),
  active: z.boolean(),
  host: z.string(),
  login: z.string(),
  tokenSource: z.string(),
})
export function accountList(response: unknown): Inventory {
  const { hosts } = z.object({ hosts: z.record(z.string(), z.array(entry)) }).parse(response)
  const items: Inventory['items'] = []
  for (const [hostname, entries] of Object.entries(hosts))
    for (const e of entries) {
      if (e.state !== 'success' || e.host !== hostname) continue
      const parsed = ProjectAccount.safeParse({ host: e.host, user: e.login })
      if (!parsed.success) continue
      const source = e.tokenSource.toLowerCase()
      if (
        source !== 'keyring' &&
        !['gh_token', 'github_token', 'gh_enterprise_token', 'github_enterprise_token'].includes(source)
      )
        continue
      items.push({ ...parsed.data, active: e.active, source: source === 'keyring' ? 'keyring' : 'env' })
    }
  return { capability: 'supported', items }
}

export function registered(accounts: Inventory, picked: ProjectAccount) {
  const matches = accounts.items.filter(
    (a) => a.host === picked.host && a.user.toLowerCase() === picked.user.toLowerCase(),
  )
  if (
    accounts.capability !== 'supported' ||
    matches.length !== 1 ||
    matches[0]?.source !== 'keyring' ||
    matches[0].user !== picked.user
  )
    invalid()
}

export async function accounts() {
  return accountList(JSON.parse(await gh(['auth', 'status', '--json', 'hosts'])))
}

export async function githubEnvironment(host: string, account: ProjectAccount | null) {
  const env = { ...process.env }
  if (account) {
    if (host !== account.host) invalid()
    registered(await accounts(), account)
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[key]
    const token = (await gh(['auth', 'token', '--hostname', host, '--user', account.user], env)).trim()
    if (!token) invalid()
    env[host === 'github.com' ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'] = token
  } else if (host !== 'github.com' && !(await accounts()).items.some((a) => a.host === host && a.active)) invalid()
  if (account)
    z.object({ login: z.literal(account.user) }).parse(JSON.parse(await gh(['api', '--hostname', host, 'user'], env)))
  return env
}
export async function githubFor(host: string, account: ProjectAccount | null): Promise<GitHubApi> {
  const env = await githubEnvironment(host, account)
  const api: GitHubApi = async (path, update) => {
    const args = ['api', '--hostname', host, path]
    if (update) args.push('--method', 'PATCH', '-f', 'sha=' + update.sha, '-F', 'force=false')
    return JSON.parse(await gh(args, env))
  }
  return api
}

type Bindings = Pick<ProjectIntegrations, 'ghAccount' | 'defaultJiraProject'>
export const bindingKey = (id: string) => 'localBindings.' + id
export function projectBindings(store: Pick<Store, 'getSetting'>, id: string) {
  return store.getSetting<Bindings>(bindingKey(id), { ghAccount: null, defaultJiraProject: null })
}
