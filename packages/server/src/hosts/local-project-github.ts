import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import * as z from 'zod'
import { JiraReference, ProjectAccount, type ProjectIntegrations } from '@pitter/protocol'
import { invalid } from './settings-error.js'

type Inventory = NonNullable<ProjectIntegrations['accounts']>
type Jira = NonNullable<ProjectIntegrations['jira']>
export type GitHubApi = (path: string, update?: { sha: string; force: false }) => Promise<unknown>
export type ProjectServices = {
  accounts(): Promise<Inventory>
  connect(host: string, account: ProjectAccount | null): Promise<GitHubApi>
  jira(): Promise<Jira>
}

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

async function accounts() {
  return accountList(JSON.parse(await gh(['auth', 'status', '--json', 'hosts'])))
}

export async function githubFor(host: string, account: ProjectAccount | null): Promise<GitHubApi> {
  const env = { ...process.env }
  if (account) {
    if (host !== account.host) invalid()
    registered(await accounts(), account)
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[key]
    const token = (await gh(['auth', 'token', '--hostname', host, '--user', account.user], env)).trim()
    if (!token) invalid()
    env[host === 'github.com' ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'] = token
  } else if (host !== 'github.com' && !(await accounts()).items.some((a) => a.host === host && a.active)) invalid()
  const api: GitHubApi = async (path, update) => {
    const args = ['api', '--hostname', host, path]
    if (update) args.push('--method', 'PATCH', '-f', 'sha=' + update.sha, '-F', 'force=false')
    return JSON.parse(await gh(args, env))
  }
  if (account) z.object({ login: z.literal(account.user) }).parse(await api('user'))
  return api
}

async function jira(): Promise<Jira> {
  const { JIRA_BASE_URL: base, JIRA_EMAIL: email, JIRA_API_TOKEN: token } = process.env
  if (!base || !email || !token) return { connected: false, items: [] }
  const url = new URL('/rest/api/3/project/search', base)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.atlassian.net') || url.username || url.password || url.port)
    invalid()
  const items: Jira['items'] = []
  const signal = AbortSignal.timeout(15000)
  for (let page = 0; page < 100; page++) {
    url.searchParams.set('startAt', String(items.length))
    const r = await fetch(url, {
      signal,
      redirect: 'error',
      headers: { authorization: 'Basic ' + Buffer.from(email + ':' + token).toString('base64') },
    })
    if (!r.ok) invalid()
    const result = z
      .object({ isLast: z.boolean(), values: z.array(JiraReference.omit({ siteId: true }).strip()) })
      .parse(await r.json())
    items.push(...result.values.map((p) => ({ ...p, siteId: url.hostname })))
    if (result.isLast) return { connected: true, items }
    if (!result.values.length) invalid()
  }
  invalid()
}

export const projectServices: ProjectServices = { accounts, connect: githubFor, jira }
