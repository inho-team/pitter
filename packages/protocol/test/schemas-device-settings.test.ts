import { describe, expect, it } from 'vitest'
import {
  ToolChange,
  sshChanges,
  automationChanges,
  pluginChanges,
  SshFields,
  SshStatus,
  AutomationTiming,
  AutomationDraft,
  AutomationRun,
} from '../src/index.js'

const id = 'item'
const revision = 'a'.repeat(64)
const token = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
describe('ssh-settings.ts', () => {
  const ref = { id, generation: 1 }
  const target = { label: 'remote', host: 'example.org', port: 22, username: 'user', allowRemoteCliControl: false }
  const update = { kind: 'sshUpdate', ...ref, revision, target, clearProxy: true }
  const changes = [
    { kind: 'sshInspect', ...ref },
    { kind: 'sshState', id },
    { kind: 'sshAdd', target },
    update,
    { kind: 'sshRemove', ...ref, revision },
  ]
  it('covers every SSH change', () => {
    expect(changes.map((c) => c.kind).sort()).toEqual(sshChanges.map((s) => s.shape.kind.value).sort())
  })
  it.each(changes)('round trips $kind and rejects extra keys', (change) => {
    const schema = sshChanges.find((s) => s.shape.kind.value === change.kind)!
    expect(schema.safeParse(change).success).toBe(true)
    expect(schema.safeParse({ ...change, extra: true }).success).toBe(false)
    expect(ToolChange.safeParse(change).data).toEqual(change)
    expect(ToolChange.safeParse({ ...change, extra: true }).success).toBe(false)
  })
  it.each([
    { generation: 0 },
    { generation: -1 },
    { revision: 'a'.repeat(63) },
    { revision: revision.toUpperCase() },
    { clearProxy: undefined },
  ])('rejects invalid updates %j', (patch) => {
    expect(ToolChange.safeParse({ ...update, ...patch }).success).toBe(false)
  })
  it('SshFields bounds the relay grace period', () => {
    expect(SshFields.safeParse({ ...target, relayGracePeriodSeconds: 60 }).success).toBe(true)
    expect(SshFields.safeParse({ ...target, relayGracePeriodSeconds: 59 }).success).toBe(false)
    expect(SshFields.safeParse({ ...target, relayGracePeriodSeconds: 604801 }).success).toBe(false)
  })
  it('SshFields rejects embedded credentials and option-like hosts', () => {
    expect(SshFields.safeParse(target).success).toBe(true)
    expect(SshFields.safeParse({ ...target, host: 'alice@example.org' }).success).toBe(false)
    expect(SshFields.safeParse({ ...target, host: '-v' }).success).toBe(false)
    expect(SshFields.safeParse({ ...target, identityFile: '-----BEGIN PRIVATE KEY-----' }).success).toBe(false)
  })
  it('SshStatus recognizes relay deployment', () => {
    expect(SshStatus.safeParse('deploying-relay').success).toBe(true)
    expect(SshStatus.safeParse('unknown').success).toBe(false)
  })
})
describe('automation-settings.ts', () => {
  const timing = { name: 'Daily', timezone: 'UTC', rrule: 'FREQ=DAILY', missedRunGraceMinutes: 1 }
  const draft = {
    ...timing,
    prompt: 'Report',
    agentId: 'codex',
    repoId: 'repo',
    enabled: true,
    dtstart: 0,
    workspace: { mode: 'existing', id: 'w', reuseSession: false },
  }
  const ref = { id, updatedAt: 1 }
  const changes = [
    { kind: 'scheduleNew' },
    { kind: 'scheduleCreate', creationKey: token, draft },
    { kind: 'scheduleUpdate', ...ref, timing },
    { kind: 'scheduleRuns', ...ref },
    { kind: 'scheduleDelete', ...ref },
    { kind: 'schedule', ...ref, enabled: false },
  ]
  it('covers every automation change', () => {
    expect(changes.map((c) => c.kind).sort()).toEqual(automationChanges.map((s) => s.shape.kind.value).sort())
  })
  it.each(changes)('round trips $kind and rejects extra keys', (change) => {
    const schema = automationChanges.find((s) => s.shape.kind.value === change.kind)!
    expect(schema.safeParse(change).success).toBe(true)
    expect(schema.safeParse({ ...change, extra: true }).success).toBe(false)
    expect(ToolChange.safeParse(change).data).toEqual(change)
    expect(ToolChange.safeParse({ ...change, extra: true }).success).toBe(false)
  })
  it('AutomationTiming requires a real time zone and positive grace period', () => {
    expect(AutomationTiming.safeParse(timing).success).toBe(true)
    expect(AutomationTiming.safeParse({ ...timing, timezone: 'Bad/Zone' }).success).toBe(false)
    expect(AutomationTiming.safeParse({ ...timing, missedRunGraceMinutes: 0 }).success).toBe(false)
  })
  it('AutomationTiming bounds names and rules', () => {
    expect(AutomationTiming.safeParse({ ...timing, name: 'x'.repeat(256), rrule: 'x'.repeat(1024) }).success).toBe(true)
    expect(AutomationTiming.safeParse({ ...timing, name: 'x'.repeat(257) }).success).toBe(false)
    expect(AutomationTiming.safeParse({ ...timing, rrule: 'x'.repeat(1025) }).success).toBe(false)
  })
  it('AutomationDraft bounds prompts', () => {
    expect(AutomationDraft.safeParse({ ...draft, prompt: 'x'.repeat(64000) }).success).toBe(true)
    expect(AutomationDraft.safeParse({ ...draft, prompt: 'x'.repeat(64001) }).success).toBe(false)
    expect(AutomationDraft.safeParse({ ...draft, prompt: ' ' }).success).toBe(false)
    expect(AutomationDraft.safeParse({ ...draft, prompt: 'a\0b' }).success).toBe(false)
  })
  it('AutomationDraft limits the start timestamp', () => {
    expect(AutomationDraft.safeParse({ ...draft, dtstart: 8640000000000000 }).success).toBe(true)
    expect(AutomationDraft.safeParse({ ...draft, dtstart: 8640000000000001 }).success).toBe(false)
    expect(AutomationDraft.safeParse({ ...draft, dtstart: -1 }).success).toBe(false)
  })
  it('AutomationDraft requires setup policy for new workspaces', () => {
    expect(
      AutomationDraft.safeParse({ ...draft, workspace: { mode: 'new_per_run', setupDecision: 'inherit' } }).success,
    ).toBe(true)
    expect(AutomationDraft.safeParse({ ...draft, workspace: { mode: 'new_per_run' } }).success).toBe(false)
  })
  const run = { id, automationId: 'a', scheduledFor: 0, trigger: 'manual', status: 'pending' }
  it('AutomationRun validates wait reasons', () => {
    expect(AutomationRun.safeParse({ ...run, waiting: { on: 'permission' } }).success).toBe(true)
    expect(AutomationRun.safeParse({ ...run, waiting: { on: 'unknown' } }).success).toBe(false)
  })
})
describe('plugin-settings.ts', () => {
  const target = { id, version: '1' }
  const catalog = { kind: 'pluginCatalogAdd', input: 'https://example.org/repo' }
  const changes = [
    { kind: 'plugin', ...target, enabled: true },
    { kind: 'pluginDev', action: 'load', path: '/plugins/demo' },
    { kind: 'pluginSystem', enabled: false },
    { kind: 'pluginRefresh' },
    { kind: 'pluginInstall', source: { kind: 'catalog', pluginKey: 'org.demo' } },
    { kind: 'pluginAction', ...target, action: 'remove' },
    catalog,
    { kind: 'pluginCatalogRemove', id },
    { kind: 'pluginCancel', token },
    { kind: 'pluginApprove', token },
  ]
  it('covers every plugin change', () => {
    expect(changes.map((c) => c.kind).sort()).toEqual(pluginChanges.map((s) => s.shape.kind.value).sort())
  })
  it.each(changes)('round trips $kind and rejects extra fields', (change) => {
    const schema = pluginChanges.find((s) => s.shape.kind.value === change.kind)!
    expect(schema.safeParse(change).success).toBe(true)
    expect(schema.safeParse({ ...change, extra: true }).success).toBe(false)
    expect(ToolChange.safeParse(change).data).toEqual(change)
    expect(ToolChange.safeParse({ ...change, extra: true }).success).toBe(false)
  })
  it.each(['-option', 'a..b', 'a.lock', 'a//b', 'a/', 'a b'])('rejects invalid ref %s', (ref) => {
    expect(ToolChange.safeParse({ ...catalog, ref }).success).toBe(false)
  })
  it.each(['https://alice@example.org/repo', 'https://example.org/repo?token=value'])(
    'rejects catalog input %#',
    (input) => {
      expect(ToolChange.safeParse({ ...catalog, input }).success).toBe(false)
    },
  )
  it.each(['constructor.demo', 'demo.prototype', 'Org.demo', 'demo'])('rejects invalid catalog key %s', (pluginKey) => {
    expect(ToolChange.safeParse({ kind: 'pluginInstall', source: { kind: 'catalog', pluginKey } }).success).toBe(false)
  })
  it.each(['relative/path', '//network/plugin', '/bad\npath'])(
    'requires a local absolute development path %#',
    (path) => {
      expect(ToolChange.safeParse({ kind: 'pluginDev', action: 'load', path }).success).toBe(false)
    },
  )
})
