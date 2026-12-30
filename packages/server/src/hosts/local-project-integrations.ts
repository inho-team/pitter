import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import {
  BindingEdit,
  IntegrationQuery,
  JiraReference,
  ProjectRemote,
  SyncProjectFork,
  type ProjectIntegrations,
  type ProjectSyncResult,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { LocalProjects } from '../projects/local-projects.js'
import { Repository } from '../projects/local-git-command.js'
import {
  MissingReference,
  projectServices,
  registered,
  type ProjectServices,
  type GitHubApi,
} from './local-project-github.js'
import { invalid } from './settings-error.js'

type Bindings = Pick<ProjectIntegrations, 'ghAccount' | 'defaultJiraProject'>
const key = (id: string) => 'localBindings.' + id
export function projectBindings(store: Pick<Store, 'getSetting'>, id: string) {
  return store.getSetting<Bindings>(key(id), { ghAccount: null, defaultJiraProject: null })
}

function remote(url: string): ProjectRemote | null {
  const match =
    /^(?:https:\/\/|ssh:\/\/git@|git@)([a-z0-9][a-z0-9.-]*)[:/]([a-z0-9-]+)\/([a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      url.trim(),
    )
  if (!match?.[3] || /^\.+$/.test(match[3])) return null
  return ProjectRemote.parse({ host: match[1], owner: match[2], repo: match[3] })
}
const slug = (r: ProjectRemote) => r.owner + '/' + r.repo
const resource = (r: ProjectRemote) => 'repos/' + slug(r)
const sha = z.string().regex(/^[a-f0-9]{40}$/)
const meta = z.object({
  full_name: z.string(),
  fork: z.boolean(),
  parent: z.object({ full_name: z.string() }).optional(),
  has_issues: z.boolean().optional(),
  default_branch: z.string().nullable().optional(),
})
async function metadata(api: GitHubApi, repo: ProjectRemote) {
  const row = meta.parse(await api(resource(repo)))
  if (row.full_name.toLowerCase() !== slug(repo).toLowerCase()) invalid()
  return row
}

export function projectIntegrations(
  store: Store,
  projects: LocalProjects,
  services: ProjectServices = projectServices,
) {
  async function context(id: string) {
    const { path } = await projects.repository(id)
    const git = await Repository.at(path)
    const read = async (name: string) => {
      if (!(await git.optional('config', '--get', 'remote.' + name + '.url'))) return null
      return remote(await git.text('remote', 'get-url', '--all', name))
    }
    const [origin, upstream] = await Promise.all([read('origin'), read('upstream')])
    const push = origin ? remote(await git.text('remote', 'get-url', '--push', '--all', 'origin')) : null
    return { path, origin, upstream, push, ...projectBindings(store, id) }
  }
  async function integrations(input: IntegrationQuery): Promise<ProjectIntegrations> {
    const { id } = IntegrationQuery.parse(input)
    const { ghAccount, defaultJiraProject, origin, upstream } = await context(id)
    const pref = projects.preferences(id).issueSourcePreference ?? 'auto'
    const [accounts, jira, info] = await Promise.all([
      services.accounts().catch(() => undefined),
      services.jira().catch(() => undefined),
      origin && pref === 'auto'
        ? services
            .connect(origin.host!, ghAccount)
            .then((api) => metadata(api, origin))
            .catch(() => undefined)
        : undefined,
    ])
    const issueSource =
      pref === 'upstream' ? upstream : pref === 'origin' ? origin : info?.has_issues === false ? upstream : origin
    return {
      ghAccount,
      defaultJiraProject,
      upstream,
      issueSource,
      ...(accounts ? { accounts } : {}),
      ...(jira ? { jira } : {}),
    }
  }
  async function changeBinding(input: BindingEdit) {
    const edit = BindingEdit.parse(input)
    const { id, previous, value } = edit
    const before = await context(id)
    if (!isDeepStrictEqual(before[edit.key], previous)) invalid()
    if (edit.key === 'ghAccount' && edit.value) {
      const account = edit.value
      if (!before.origin || before.origin.host !== account.host) invalid()
      registered(await services.accounts(), account)
      await metadata(await services.connect(account.host, account), before.origin)
    } else if (edit.key === 'defaultJiraProject' && edit.value) {
      const selected = edit.value
      const jira = await services.jira()
      const matches = jira.items.filter((p) => p.siteId === selected.siteId && p.id === selected.id)
      if (
        !jira.connected ||
        matches.length !== 1 ||
        !isDeepStrictEqual(JiraReference.strip().parse(matches[0]), selected)
      )
        invalid()
    }
    if (!isDeepStrictEqual(await context(id), before)) invalid()
    const saved = { ...projectBindings(store, id), [edit.key]: value }
    store.setSetting(key(id), saved)
    return { ...saved, upstream: before.upstream }
  }
  async function syncFork(input: SyncProjectFork): Promise<ProjectSyncResult> {
    const { id, upstream: expected } = SyncProjectFork.parse(input)
    const before = await context(id)
    const { origin, upstream, ghAccount } = before
    const blocked = (reason: NonNullable<ProjectSyncResult['reason']>): ProjectSyncResult => ({
      status: 'blocked',
      reason,
      ahead: 0,
      behind: 0,
    })
    if (!origin || !isDeepStrictEqual(origin, before.push)) return blocked('missing-origin')
    if (!upstream) return blocked('missing-upstream')
    if (!isDeepStrictEqual(upstream, expected) || origin.host !== upstream.host) return blocked('upstream-mismatch')
    const verify = async () => {
      const list = await projects.list()
      const main = list.worktrees.filter((w) => w.repoId === id && w.isMain)
      if (
        list.truncated ||
        main.length !== 1 ||
        main[0]?.path !== before.path ||
        !isDeepStrictEqual(before, await context(id))
      )
        invalid()
    }
    await verify()
    const api = await services.connect(origin.host!, ghAccount)
    const fork = await metadata(api, origin)
    if (!fork.fork || fork.parent?.full_name.toLowerCase() !== slug(upstream).toLowerCase())
      return blocked('upstream-mismatch')
    const branchName = (await metadata(api, upstream)).default_branch
    if (!branchName) return blocked('missing-upstream-default-branch')
    const branch = branchName
      .split('/')
      .map((part) => {
        if (!part || part === '.' || part === '..') invalid()
        return encodeURIComponent(part)
      })
      .join('/')
    const head = async (repo: ProjectRemote) =>
      z.object({ object: z.object({ sha }) }).parse(await api(resource(repo) + '/git/ref/heads/' + branch)).object.sha
    const dest = await head(origin).catch((error: unknown) => {
      if (error instanceof MissingReference) return null
      throw error
    })
    if (!dest) return blocked('missing-origin-branch')
    const source = await head(upstream)
    const counts = z
      .object({ ahead_by: z.number().int().nonnegative(), behind_by: z.number().int().nonnegative() })
      .parse(await api(resource(origin) + '/compare/' + dest + '...' + source))
    const result = { branchName, ahead: counts.behind_by, behind: counts.ahead_by }
    if (result.ahead) return { ...result, status: 'blocked', reason: 'diverged' }
    if (!result.behind && source === dest) return { ...result, status: 'up-to-date' }
    if (!result.behind || (await head(origin)) !== dest || (await head(upstream)) !== source) invalid()
    if (
      !isDeepStrictEqual(fork, await metadata(api, origin)) ||
      (await metadata(api, upstream)).default_branch !== branchName
    )
      invalid()
    await verify()
    const response = await api(resource(origin) + '/git/refs/heads/' + branch, { sha: source, force: false })
    z.object({ object: z.object({ sha: z.literal(source) }) }).parse(response)
    return { ...result, status: 'synced' }
  }
  return { integrations, changeBinding, syncFork }
}
