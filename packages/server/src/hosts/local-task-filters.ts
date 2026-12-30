import * as z from 'zod'
import type { TaskPage, TaskScope, ToolChange } from '@pitter/protocol'
import { sha256 } from '../projects/git-contents.js'
import { Repository } from '../projects/local-git-command.js'
import type { LocalProjects } from '../projects/local-projects.js'
import type { Store } from '../storage/store.js'
import { invalid } from './settings-error.js'

type Source = TaskScope['items'][number]['sources'][number] & { project: string }
type Workspace = { id: string; teams: { id: string; name: string }[] }
type Selection = Extract<ToolChange, { kind: 'taskSelection' }>
export type TaskSources = {
  repositories(): Promise<Source[]>
  linear(): Promise<Workspace | null>
}

const label = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const result = z.object({
  data: z.object({
    organization: z.object({ id: label, name: label }),
    teams: z.object({
      nodes: z.array(z.object({ id: label, name: label, key: label })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: label.nullable() }),
    }),
  }),
  errors: z.array(z.unknown()).max(0).optional(),
})

export async function linearWorkspace(key = process.env.LINEAR_API_KEY, request = fetch): Promise<Workspace | null> {
  if (!key) return null
  const query = `query TaskTeams($after: String) {
    organization { id name }
    teams(first: 100, after: $after) { nodes { id name key } pageInfo { hasNextPage endCursor } }
  }`
  const signal = AbortSignal.timeout(15000)
  const teams: Workspace['teams'] = []
  let workspace: string | undefined
  let after: string | null = null
  for (let i = 0; i < 100; i++) {
    const response = await request('https://api.linear.app/graphql', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { authorization: key, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { after } }),
    }).catch(invalid)
    if (response.status === 401 || response.status === 403) return null
    if (!response.ok) invalid()
    const parsed = result.safeParse(await response.json().catch(invalid))
    if (!parsed.success) invalid()
    const { organization, teams: page } = parsed.data.data
    if (workspace && workspace !== organization.id) invalid()
    workspace = organization.id
    for (const t of page.nodes) teams.push({ id: t.id, name: [organization.name, t.name, t.key].join(' · ') })
    if (!page.pageInfo.hasNextPage) return { id: workspace, teams }
    if (!page.pageInfo.endCursor || page.pageInfo.endCursor === after) invalid()
    after = page.pageInfo.endCursor
  }
  invalid()
}

// Use registered projects only. Read local Git metadata without contacting a remote
// or forwarding a repository URL, embedded credential or folder to the client.
export async function taskRepositories(projects: LocalProjects): Promise<Source[]> {
  const { repos } = await projects.list()
  const sources: Source[] = []
  for (const repo of repos) {
    if (repo.folderOnly || repo.hidden) continue
    const git = await Repository.at(repo.path)
    const preferred = projects.preferences(repo.id).issueSourcePreference
    const names = preferred && preferred !== 'auto' ? [preferred] : ['upstream', 'origin']
    for (const name of names) {
      const url = (await git.optional('config', '--local', '--get', 'remote.' + name + '.url'))?.trim()
      const match = /^(?:https:\/\/|ssh:\/\/git@|git@)([a-z\d.-]+)[:/]([\w.-]+(?:\/[\w.-]+)+)\/?$/i.exec(url ?? '')
      if (!match) continue
      const project = sha256(
        [match[1], match[2]]
          .join('/')
          .toLowerCase()
          .replace(/\.git$/, ''),
      )
      sources.push({ id: repo.id, name: repo.name, project, remote: false })
      break
    }
  }
  return sources
}

function group(sources: Source[]) {
  const groups = new Map<string, TaskScope['items'][number]>()
  for (const { id, name, project, remote } of sources.toSorted((a, b) => Number(a.remote) - Number(b.remote))) {
    const group = groups.get(project) ?? { id: sha256(project), name, sources: [] }
    group.sources.push({ id, name, remote })
    groups.set(project, group)
  }
  return [...groups.values()]
}

async function inventory(page: TaskPage, sources: TaskSources) {
  if (page === 'taskRepos') return { scope: page, items: group(await sources.repositories()) }
  const workspace = await sources.linear()
  if (!workspace) return null
  return {
    scope: page + '.' + sha256(workspace.id),
    items: workspace.teams.map(({ id, name }) => ({ id, name, sources: [] })),
  }
}

export async function taskFilter(
  store: Store,
  sources: TaskSources,
  page: TaskPage,
  edit?: Selection,
): Promise<TaskScope> {
  const data = await inventory(page, sources)
  if (!data) {
    if (edit) invalid()
    return { page, state: 'disconnected', revision: '', selected: [], all: false, missing: 0, items: [] }
  }
  const { scope, items } = data
  const key = 'taskFilter.' + scope
  const groups = new Map<string, string>()
  const defaults: string[] = []
  for (const item of items) {
    const ids = item.sources.length ? item.sources.map((s) => s.id) : [item.id]
    defaults.push(ids[0]!)
    for (const id of ids) {
      if (groups.has(id)) invalid()
      groups.set(id, item.id)
    }
  }
  function snapshot(saved: string[] | null): TaskScope {
    const selected = saved === null ? defaults : saved.filter((id) => groups.has(id))
    const revision = sha256(JSON.stringify([scope, items, saved]))
    const missing = saved === null ? 0 : saved.length - selected.length
    return { page, state: 'ready', revision, all: saved === null, selected, missing, items }
  }
  const current = () => snapshot(store.getSetting<string[] | null>(key, null))
  if (!edit) return current()
  const { selection } = edit
  if (selection) {
    const choices = new Set(selection.map((id) => groups.get(id)))
    if (!selection.length || choices.has(undefined) || choices.size !== selection.length) invalid()
  }
  store.transaction(() => {
    if (edit.page !== page || current().revision !== edit.revision) invalid()
    store.setSetting(key, selection)
  })
  return snapshot(selection)
}
