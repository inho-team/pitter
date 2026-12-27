import { EventEmitter } from 'node:events'
import { mkdtempSync, renameSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { LiveFiles } from '../src/live/live-files.js'
import { TemplateFiles } from '../src/live/template-files.js'
import { PromptProfiles } from '../src/teams/prompt-profiles.js'
import { draftSettings } from '../src/hosts/templates.js'

afterEach(() => vi.useRealTimers())
test('coalesces skill changes in 150 ms and ignores temporary and privileged paths', () => {
  vi.useFakeTimers()
  const root = mkdtempSync(join(tmpdir(), 'live-'))
  const changed = vi.fn()
  const watchers = new Map<string, (path: string | null) => void>()
  const live = new LiveFiles({
    dataDir: root,
    home: root,
    botsDir: join(root, 'bots'),
    changed,
    listen: (path, callback) => {
      watchers.set(path, callback)
      return Object.assign(new EventEmitter(), { close: vi.fn() })
    },
  })
  try {
    live.start()
    const skill = watchers.get(join(root, '.codex', 'skills'))!
    const bot = watchers.get(join(root, 'bots'))!
    for (const file of [
      '.hidden/SKILL.md',
      'demo/SKILL.md.tmp',
      'demo/.SKILL.md',
      'demo/SKILL.md~',
      '../SKILL.md',
      'mcp/SKILL.md',
    ])
      skill(file)
    for (const file of [
      'x/.claude/settings.json',
      'x/permissionMode.md',
      'x/approvals.md',
      'x/admin-lock.md',
      'x/AGENTS.md.swp',
    ])
      bot(file)
    for (const file of [
      'permissions.md',
      'approvals.md',
      'assistant-approvals.md',
      'channelAccess.md',
      'rrule.md',
      'mcp-management.md',
      'admin-lock.md',
      'settings.json',
    ])
      watchers.get(join(root, 'prompts'))!(file)
    skill('demo/SKILL.md')
    skill('demo/SKILL.md')
    vi.advanceTimersByTime(149)
    expect(changed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(changed).toHaveBeenCalledExactlyOnceWith({ kind: 'skill', name: 'demo' })
    expect(live.take('x', 's')).toContain('demo updated')
    expect(live.take('x', 's')).toBe('')
    bot('x/AGENTS.md')
    vi.advanceTimersByTime(150)
    expect(live.take('x', 's')).toContain('AGENTS.md updated')
    expect(live.take('y', 'other')).not.toContain('AGENTS.md')
  } finally {
    live.close()
    rmSync(root, { recursive: true, force: true })
  }
  expect(vi.getTimerCount()).toBe(0)
})
test('unsupported directory watching uses unreferenced polling and refreshes both catalogs', () => {
  vi.useFakeTimers()
  const root = mkdtempSync(join(tmpdir(), 'live-'))
  mkdirSync(join(root, 'templates'))
  const file = join(root, 'templates', 'handoff.md')
  writeFileSync(file, 'old')
  const profiles = new PromptProfiles(root)
  profiles.save('gpt', 'old')
  const templates = new TemplateFiles(root)
  const changes: string[] = []
  const live = new LiveFiles({
    dataDir: root,
    home: root,
    listen: () => {
      throw new Error('unsupported')
    },
    changed: (event) => {
      changes.push(event.kind)
      if (event.kind === 'template') templates.invalidate()
      if (event.kind === 'profile') profiles.invalidate()
    },
  })
  const interval = vi.spyOn(globalThis, 'setInterval')
  try {
    live.start()
    expect(interval.mock.results[0]!.value.hasRef()).toBe(false)
    const read = () =>
      draftSettings(
        { getSetting: () => null, setSetting: () => {} },
        { personal: 'personal' },
        undefined,
        templates.read(),
      ).personal?.handoff?.body
    expect(read()).toBe('old')
    writeFileSync(file, 'new draft')
    writeFileSync(join(root, 'profiles', 'gpt.md'), 'updated guide')
    vi.advanceTimersByTime(1999)
    expect(read()).toBe('old')
    vi.advanceTimersByTime(151)
    expect(changes.sort()).toEqual(['profile', 'template'])
    expect(read()).toBe('new draft')
    expect(profiles.get('gpt').adapter).toBe('updated guide')
  } finally {
    live.close()
    interval.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
  expect(vi.getTimerCount()).toBe(0)
})

test('a real skill replacement reports only the final name', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watch-'))
  const folder = join(root, '.agents', 'skills', 'sample')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), 'before')
  const changed = vi.fn()
  const live = new LiveFiles({ dataDir: root, home: root, changed })
  try {
    live.start()
    writeFileSync(join(folder, '.draft'), 'after')
    renameSync(join(folder, '.draft'), join(folder, 'SKILL.md'))
    await vi.waitFor(() => expect(changed).toHaveBeenCalledExactlyOnceWith({ kind: 'skill', name: 'sample' }), {
      timeout: 4500,
    })
  } finally {
    live.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('reconciles a replacement missed while the native watcher starts', () => {
  vi.useFakeTimers()
  const root = mkdtempSync(join(tmpdir(), 'watch-start-'))
  const folder = join(root, '.agents', 'skills', 'sample')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), 'before')
  const changed = vi.fn()
  const live = new LiveFiles({
    dataDir: root,
    home: root,
    changed,
    listen: () => Object.assign(new EventEmitter(), { close: vi.fn() }),
  })
  try {
    live.start()
    writeFileSync(join(folder, '.draft'), 'after')
    renameSync(join(folder, '.draft'), join(folder, 'SKILL.md'))
    vi.advanceTimersByTime(500)
    expect(changed).toHaveBeenCalledExactlyOnceWith({ kind: 'skill', name: 'sample' })
  } finally {
    live.close()
    rmSync(root, { recursive: true, force: true })
  }
  expect(vi.getTimerCount()).toBe(0)
})
