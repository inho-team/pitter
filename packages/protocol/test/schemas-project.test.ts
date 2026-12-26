import { describe, expect, it } from 'vitest'
import {
  groupOf,
  projectSymbols,
  ProjectChange,
  ProjectIcon,
  projectActions,
  isLaunchAction,
  WorkspacePath,
  EditorFormatter,
  ProjectTerms,
  TreeTerminal,
  TreeLink,
  TreeWorktree,
  TreeRepo,
  VisibilityQuery,
  VisibilityEdit,
  VisibilityFields,
  ProjectActionQuery,
  ActionFields,
  ProjectActionEdit,
  HookFields,
  ReadHooks,
  EditHooks,
  ProjectAccount,
  ProjectRemote,
  IntegrationQuery,
  BindingEdit,
  ProjectSyncResult,
} from '../src/index.js'

const id = 'repo'
const revision = 'a'.repeat(64)
describe('project-preferences.ts', () => {
  it('WorkspacePath rejects surrounding spaces and control characters', () => {
    expect(WorkspacePath.safeParse('/work/my project').success).toBe(true)
    expect(WorkspacePath.safeParse(' /work').success).toBe(false)
    expect(WorkspacePath.safeParse('/work ').success).toBe(false)
    expect(WorkspacePath.safeParse('/a\nb').success).toBe(false)
    expect(WorkspacePath.safeParse('/a\0b').success).toBe(false)
  })
  const formatter = { command: 'prettier', include: ['*.ts'] }
  it('EditorFormatter requires single-line commands', () => {
    expect(EditorFormatter.safeParse(formatter).success).toBe(true)
    expect(EditorFormatter.safeParse({ ...formatter, command: 'a\nb' }).success).toBe(false)
    expect(EditorFormatter.safeParse({ ...formatter, command: 'a\0b' }).success).toBe(false)
  })
  it('EditorFormatter limits include patterns', () => {
    expect(EditorFormatter.safeParse({ ...formatter, include: Array(32).fill('*.ts') }).success).toBe(true)
    expect(EditorFormatter.safeParse({ ...formatter, include: Array(33).fill('*.ts') }).success).toBe(false)
  })
  it('ProjectChange rejects in-place formatting flags', () => {
    expect(ProjectChange.safeParse({ id, updates: { editorFormatter: formatter } }).success).toBe(true)
    expect(
      ProjectChange.safeParse({ id, updates: { editorFormatter: { ...formatter, command: 'prettier --write' } } })
        .success,
    ).toBe(false)
  })
  const term = { term: 'Pitter', heardAs: 'pitter' }
  it('ProjectTerms requires unique term and pronunciation pairs', () => {
    expect(ProjectTerms.safeParse([term, { ...term, heardAs: 'pita' }]).success).toBe(true)
    expect(ProjectTerms.safeParse([term, term]).success).toBe(false)
  })
  it('ProjectChange requires previous terms only for terminology changes', () => {
    expect(ProjectChange.safeParse({ id, updates: { dictationTerms: [term] }, previousTerms: [] }).success).toBe(true)
    expect(ProjectChange.safeParse({ id, updates: { dictationTerms: [term] } }).success).toBe(false)
    expect(ProjectChange.safeParse({ id, updates: { draft: true }, previousTerms: [] }).success).toBe(false)
  })
  const links = { id, previousLinks: [], updates: { symlinkPaths: ['a/b', 'a/c'] } }
  it('ProjectChange requires previous links and a single update', () => {
    expect(ProjectChange.safeParse(links).success).toBe(true)
    expect(ProjectChange.safeParse({ id, updates: links.updates }).success).toBe(false)
    expect(ProjectChange.safeParse({ ...links, updates: { ...links.updates, draft: true } }).success).toBe(false)
  })
  it.each([
    ['a', 'a'],
    ['a', 'A'],
    ['Café', 'cafe\u0301'],
    ['a', 'a/b'],
    ['a/b/c', 'A'],
    ['a/.Git/config'],
    ['a/../b'],
    ['a\\b'],
  ])('rejects duplicate, nested or invalid links %#', (...symlinkPaths) => {
    expect(ProjectChange.safeParse({ ...links, updates: { symlinkPaths } }).success).toBe(false)
  })
})
describe('project-icon.ts', () => {
  it.each(projectSymbols)('recognizes symbol %s', (name) => {
    expect(ProjectIcon.safeParse({ type: 'lucide', name }).success).toBe(true)
  })
  it('ProjectIcon checks symbol names', () => {
    expect(ProjectIcon.safeParse({ type: 'lucide', name: 'Folder' }).success).toBe(true)
    expect(ProjectIcon.safeParse({ type: 'lucide', name: 'folder' }).success).toBe(false)
  })
  it('ProjectIcon limits monograms by grapheme count', () => {
    expect(ProjectIcon.safeParse({ type: 'letters', text: 'A\u0301한' }).success).toBe(true)
    expect(ProjectIcon.safeParse({ type: 'letters', text: 'ABC' }).success).toBe(false)
    expect(ProjectIcon.safeParse({ type: 'letters', text: '!' }).success).toBe(false)
  })
  it('ProjectIcon rejects whitespace around emoji', () => {
    expect(ProjectIcon.safeParse({ type: 'emoji', emoji: '🌱' }).success).toBe(true)
    expect(ProjectIcon.safeParse({ type: 'emoji', emoji: ' 🌱' }).success).toBe(false)
  })
})
describe('tree.ts', () => {
  const terminal = { id: 't', title: 'test' }
  const tree = { id: 'w', branch: 'main', isMain: true, displayName: 'Main', terminals: [terminal] }
  it('TreeTerminal accepts only true as the ended marker', () => {
    expect(TreeTerminal.safeParse({ ...terminal, ended: true }).success).toBe(true)
    expect(TreeTerminal.safeParse({ ...terminal, ended: false }).success).toBe(false)
  })
  it('TreeLink validates the item kind', () => {
    expect(TreeLink.safeParse({ kind: 'pr', key: '1', url: 'url' }).success).toBe(true)
    expect(TreeLink.safeParse({ kind: 'other', key: '1', url: 'url' }).success).toBe(false)
  })
  it('TreeWorktree validates nested terminals', () => {
    expect(TreeWorktree.safeParse(tree).success).toBe(true)
    expect(TreeWorktree.safeParse({ ...tree, terminals: [{ id: 't' }] }).success).toBe(false)
  })
  it('TreeRepo requires worktrees', () => {
    expect(TreeRepo.safeParse({ id, name: 'Demo', worktrees: [tree] }).success).toBe(true)
    expect(TreeRepo.safeParse({ id, name: 'Demo' }).success).toBe(false)
  })
  it('walks parents from child to root without relying on input order', () => {
    const groups = [
      { id: 'child', name: 'Alpha', parentId: 'root' },
      { id: 'root', name: 'Zulu' },
    ]
    expect(groupOf(groups, 'child')).toEqual({ group: { id: 'child', name: 'Zulu / Alpha' } })
    expect(groupOf(groups, 'missing')).toEqual({})
    expect(groupOf(groups, undefined)).toEqual({})
  })
  it('stops at cycles and missing parents', () => {
    const a = { id: 'a', name: 'A', parentId: 'b' }
    const b = { id: 'b', name: 'B', parentId: 'a' }
    expect(groupOf([a, b], 'a')).toEqual({ group: { id: 'a', name: 'B / A' } })
    expect(groupOf([a], 'a')).toEqual({ group: { id: 'a', name: 'A' } })
  })
})
describe('worktree-visibility.ts edit envelope', () => {
  const fields = { sources: [], builtIn: { claude: 'show' }, custom: {} }
  it('VisibilityQuery allows global scope but rejects an empty project id', () => {
    expect(VisibilityQuery.safeParse({}).success).toBe(true)
    expect(VisibilityQuery.safeParse({ id: '' }).success).toBe(false)
  })
  it('VisibilityEdit requires a lowercase revision', () => {
    expect(VisibilityEdit.safeParse({ id, fields, revision }).success).toBe(true)
    expect(VisibilityEdit.safeParse({ id, fields }).success).toBe(false)
    expect(VisibilityEdit.safeParse({ id, fields, revision: revision.toUpperCase() }).success).toBe(false)
  })
  it('VisibilityFields bounds the number of sources', () => {
    expect(VisibilityFields.safeParse(fields).success).toBe(true)
    expect(
      VisibilityFields.safeParse({ ...fields, sources: Array(33).fill({ id: 'a', rootPath: '/a' }) }).success,
    ).toBe(false)
  })
})
describe('project-action.ts', () => {
  it('separates text generation from actions that launch an agent', () => {
    expect(projectActions.filter((a) => !isLaunchAction(a))).toEqual(['commitMessage', 'pullRequest', 'branchName'])
    expect(isLaunchAction('fixChecks')).toBe(true)
  })
  it('ProjectActionQuery requires a recognized action', () => {
    expect(ProjectActionQuery.safeParse({ id, action: 'branchName' }).success).toBe(true)
    expect(ProjectActionQuery.safeParse({ id, action: 'unknown' }).success).toBe(false)
  })
  it('ActionFields disallows empty templates and NUL arguments', () => {
    expect(ActionFields.safeParse({ commandInputTemplate: 'Review' }).success).toBe(true)
    expect(ActionFields.safeParse({ commandInputTemplate: ' ' }).success).toBe(false)
    expect(ActionFields.safeParse({ agentArgs: 'a\0b' }).success).toBe(false)
  })
  const edit = { id, revision, action: 'fixChecks', fields: { surface: 'chat' }, confirmed: true }
  it('ProjectActionEdit allows surfaces only on launch actions', () => {
    expect(ProjectActionEdit.safeParse(edit).success).toBe(true)
    expect(ProjectActionEdit.safeParse({ ...edit, action: 'branchName' }).success).toBe(false)
    expect(ProjectActionEdit.safeParse({ ...edit, confirmed: false }).success).toBe(false)
    expect(ProjectActionEdit.safeParse({ ...edit, model: { id: 'test' } }).success).toBe(false)
  })
  const generation = { ...edit, action: 'branchName', fields: { agentId: 'codex' }, verifyCatalog: true }
  it('ProjectActionEdit requires a model when verifying a catalog', () => {
    expect(ProjectActionEdit.safeParse({ ...generation, model: { id: 'test' } }).success).toBe(true)
    expect(ProjectActionEdit.safeParse(generation).success).toBe(false)
    expect(ProjectActionEdit.safeParse({ ...generation, model: { id: null } }).success).toBe(false)
  })
})
describe('project-hooks.ts', () => {
  const fields = { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: '', archive: '' }
  it('HookFields validates scripts', () => {
    expect(HookFields.safeParse(fields).success).toBe(true)
    expect(HookFields.safeParse({ ...fields, setup: 'x\0y' }).success).toBe(false)
    expect(HookFields.safeParse({ ...fields, archive: 'a'.repeat(65537) }).success).toBe(false)
  })
  it('ReadHooks requires explicit script access', () => {
    expect(ReadHooks.safeParse({ id, readScripts: true }).success).toBe(true)
    expect(ReadHooks.safeParse({ id, readScripts: false }).success).toBe(false)
  })
  it('EditHooks requires confirmation and a revision', () => {
    expect(EditHooks.safeParse({ id, revision, fields, confirmed: true }).success).toBe(true)
    expect(EditHooks.safeParse({ id, revision, fields, confirmed: false }).success).toBe(false)
    expect(EditHooks.safeParse({ id, fields, confirmed: true }).success).toBe(false)
  })
})
describe('project-integrations.ts', () => {
  const account = { host: 'github.com', user: 'alice' }
  it('ProjectAccount rejects URLs and whitespace in users', () => {
    expect(ProjectAccount.safeParse(account).success).toBe(true)
    expect(ProjectAccount.safeParse({ ...account, host: 'https://github.com' }).success).toBe(false)
    expect(ProjectAccount.safeParse({ ...account, user: 'a b' }).success).toBe(false)
  })
  it('ProjectRemote requires a repository name', () => {
    expect(ProjectRemote.safeParse({ owner: 'org', repo: 'demo' }).success).toBe(true)
    expect(ProjectRemote.safeParse({ owner: 'org', repo: ' ' }).success).toBe(false)
  })
  it('IntegrationQuery requires a project', () => {
    expect(IntegrationQuery.safeParse({ id, refresh: true }).success).toBe(true)
    expect(IntegrationQuery.safeParse({ refresh: true }).success).toBe(false)
  })
  const edit = { id, confirmed: true, key: 'ghAccount', previous: null, value: account }
  it('BindingEdit requires the previous account and confirmation', () => {
    expect(BindingEdit.safeParse(edit).success).toBe(true)
    expect(BindingEdit.safeParse({ ...edit, confirmed: false }).success).toBe(false)
    expect(BindingEdit.safeParse({ ...edit, previous: undefined }).success).toBe(false)
  })
  const result = { status: 'blocked', reason: 'diverged', ahead: 2, behind: 1 }
  it('ProjectSyncResult validates divergence counters', () => {
    expect(ProjectSyncResult.safeParse(result).success).toBe(true)
    expect(ProjectSyncResult.safeParse({ ...result, behind: -1 }).success).toBe(false)
    expect(ProjectSyncResult.safeParse({ ...result, reason: 'unknown' }).success).toBe(false)
  })
})
