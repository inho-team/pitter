import { DraftEdit, DraftName, DraftTarget, StarterDraft, type DraftLayers, type DraftScope } from '@pitter/protocol'
import type { Context } from 'hono'
type Catalog = {
  worktrees(host: string): Promise<{
    repos: { id: string; hidden?: boolean; groupId?: string | null }[]
    worktrees: { id: string; repoId: string }[]
  }>
}
type Templates = { templates(target: DraftTarget, edit?: DraftEdit): Promise<DraftLayers> }
type SettingsStore = { getSetting(key: string, fallback: null): unknown; setSetting(key: string, value: unknown): void }

type Keys = Partial<Record<DraftScope, string>>
export async function draftKeys(hosts: Catalog, target: DraftTarget): Promise<Keys> {
  if ('personal' in target) return { personal: 'personal' }
  const { repos, worktrees } = await hosts.worktrees(target.host)
  const id = 'project' in target ? target.project : worktrees.find((w) => w.id === target.worktree)?.repoId
  const repo = repos.find((r) => r.id === id && !r.hidden)
  if (!repo) throw new Error('Unknown project.')
  return {
    personal: 'personal',
    workspace: JSON.stringify([target.host, repo.groupId ?? null]),
    project: JSON.stringify([target.host, repo.id]),
  }
}

export function draftSettings(store: SettingsStore, keys: Keys, edit?: DraftEdit, files?: DraftLayers['personal']) {
  const layers: DraftLayers = files && Object.keys(files).length ? { personal: { ...files } } : {}
  const key = (scope: DraftScope, name: DraftName) => 'templates.' + scope + '.' + keys[scope] + '.' + name
  for (const scope of ['personal', 'workspace', 'project'] as const) {
    if (!keys[scope]) continue
    for (const name of DraftName.options) {
      const saved = StarterDraft.safeParse(store.getSetting(key(scope, name), null))
      if (saved.success) (layers[scope] ??= {})[name] = saved.data
    }
  }
  if (edit) {
    const { scope, name, previous, draft } = edit
    if (!keys[scope] || JSON.stringify(layers[scope]?.[name] ?? null) !== JSON.stringify(previous))
      throw new Error('Reload before saving.')
    store.setSetting(key(scope, name), draft)
    if (draft) (layers[scope] ??= {})[name] = draft
    else if (scope === 'personal' && files?.[name]) (layers.personal ??= {})[name] = files[name]
    else delete layers[scope]?.[name]
  }
  return layers
}

export function draftRoute(hosts: Templates, readOnly = false) {
  return async (c: Context) => {
    c.header('Cache-Control', 'no-store')
    try {
      const input = await c.req.json()
      if (c.req.method === 'PATCH') {
        if (readOnly) return c.json({ code: 'forbidden', message: 'Edit drafts on the computer.' }, 403)
        const edit = DraftEdit.parse(input)
        return c.json(await hosts.templates(edit.target, edit))
      }
      return c.json(await hosts.templates(DraftTarget.parse(input)))
    } catch {
      return c.json({ code: 'bad_request', message: 'Check the project and reload the drafts.' }, 400)
    }
  }
}
