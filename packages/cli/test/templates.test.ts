import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { starter } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, worktree } from './helpers.js'

test('an agent submits an unapproved proposal and reports refusal without retrying', async () => {
  const r = rig({ reply: {} })
  r.io.env.PITTER_AGENT_SESSION_ID = 'chat'
  const request = r.io.fetch
  r.io.fetch = async (url, init) => {
    const reply = await request(url, init)
    return String(url).endsWith('/settings')
      ? Response.json({ code: 'forbidden', message: 'Approval refused.' }, { status: 403 })
      : reply
  }
  expect(await run(['template', 'edit', 'handoff', '--scope', 'personal', '--lang', 'ko'], r.io)).toBe(1)
  expect(r.calls.map((c) => c.method)).toEqual(['POST', 'POST'])
  expect(r.calls[1]?.body).toMatchObject({ op: 'template', edit: { draft: { language: 'ko' } } })
  expect(r.calls[1]?.body).not.toHaveProperty('edit.approved')
  expect(r.err()).toContain('Approval refused.')
})
test('editing and resetting require confirmation and distinguish empty from absent', async () => {
  for (const action of ['edit', 'reset']) {
    const r = rig({ replies: [() => ({ worktree }), () => ({}), () => ({ result: {} })] })
    const file = join(r.dir, 'empty.md')
    writeFileSync(file, '')
    expect(
      await run(
        [
          'template',
          action,
          'handoff',
          '--scope',
          'workspace',
          ...(action === 'edit' ? ['--body-file', file, '--lang', 'ko', '--style', 'brief'] : []),
        ],
        r.io,
      ),
    ).toBe(0)
    expect(r.calls.at(-1)).toMatchObject({
      method: 'POST',
      body: {
        op: 'template',
        edit: {
          scope: 'workspace',
          target: { host: worktree.hostId, worktree: worktree.id },
          previous: null,
          draft: action === 'reset' ? null : { language: 'ko', style: 'brief', body: '' },
        },
      },
    })
  }
})
test('overrides are fenced in the skills and preserve arbitrary Markdown in show', async () => {
  const body = '~~~\n```\n## custom\n'
  for (const action of [
    ['skills', 'get', 'pitter-work'],
    ['template', 'show', 'handoff'],
  ]) {
    const r = rig({
      replies: [() => ({ worktree }), () => ({ project: { handoff: { ...starter('handoff'), body } } })],
    })
    expect(await run(action, r.io)).toBe(0)
    if (action[0] === 'skills') expect(r.out()).toContain('### handoff (project)\n\n````markdown\n' + body)
    else expect(r.out()).toBe(body)
  }
})
test('broken settings do not block work and list works offline', async () => {
  const r = rig({ reply: { personal: { handoff: 'broken' } } })
  expect(await run(['skills', 'get', 'pitter-team'], r.io)).toBe(0)
  expect(r.out()).toContain('### handoff (default)')
  const list = rig({ noFile: true })
  expect(await run(['template', 'list', '--json'], list.io)).toBe(0)
  expect(JSON.parse(list.out())).toHaveLength(8)
  expect(list.out()).toContain('starter_autonomy')
  expect(list.out()).toContain('starter_checkpoint')
  expect(r.out()).not.toContain('### starter_')
})

test('all eight drafts have shorter English and Korean variants', () => {
  for (const name of [
    'task_request',
    'completion_report',
    'pr_body',
    'handoff',
    'brief_share',
    'structured_report',
    'starter_autonomy',
    'starter_checkpoint',
  ] as const) {
    for (const lang of ['en', 'ko'] as const) {
      const short = starter(name, lang, 'brief').body
      expect(short.length).toBeGreaterThan(0)
      const detailed = starter(name, lang).body
      expect(short.length).toBeLessThan(detailed.length)
      expect(/[가-힣]/.test(detailed)).toBe(lang === 'ko')
      for (const line of short.split('\n')) expect(detailed.split('\n')).toContain(line)
      expect(/[가-힣]/.test(short)).toBe(lang === 'ko')
    }
  }
})

test('the document guide uses the current worktree and prints only the effective draft', async () => {
  const draft = starter('brief_share')
  const layers = {
    personal: { brief_share: { ...draft, body: 'personal-fixture-431' } },
    workspace: { brief_share: { ...draft, body: 'workspace-fixture-431' } },
    project: { brief_share: { ...draft, body: 'project note' } },
  }
  const r = rig({ replies: [() => ({ worktree }), () => layers] })
  expect(await run(['skills', 'get', 'pitter-document'], r.io)).toBe(0)
  expect(r.calls[1]?.body).toEqual({ host: worktree.hostId, worktree: worktree.id })
  expect(r.out()).toContain('### brief_share (project)\n\n```markdown\nproject note')
  expect(r.out()).not.toMatch(/personal-fixture-431|workspace-fixture-431/)
})

test('remote document guides use built-ins without requesting personal or project content', async () => {
  const r = rig()
  const file = join(r.dir, 'connection.json')
  writeFileSync(file, JSON.stringify({ v: 1, url: 'https://example.invalid', token: 'test' }))
  writeFileSync(join(r.dir, 'current'), '1.0.0')
  r.io.env.PITTER_CONNECTION = file
  expect(await run(['skills', 'get', 'krill-document'], r.io)).toBe(0)
  expect(r.calls).toEqual([])
  expect(r.out()).toContain('### structured_report (default)')
})

test.each(['edit', 'reset'])(
  'personal brief_share %s needs approval and targets only personal settings',
  async (action) => {
    const previous = starter('brief_share')
    const r = rig({ replies: [() => ({ personal: { brief_share: previous } }), () => ({ result: {} })] })
    const options = action === 'edit' ? ['--lang', 'ko'] : []
    expect(await run(['template', action, 'brief_share', '--scope', 'personal', ...options], r.io)).toBe(0)
    expect(r.calls[0]?.body).toEqual({ personal: true })
    expect(r.calls[1]).toMatchObject({
      method: 'POST',
      body: {
        op: 'template',
        edit: {
          target: { personal: true },
          scope: 'personal',
          name: 'brief_share',
          previous,
          draft: action === 'edit' ? starter('brief_share', 'ko') : null,
        },
      },
    })
  },
)

test.each(['starter_autonomy', 'starter_checkpoint'] as const)(
  'editing %s still requires server confirmation',
  async (name) => {
    const r = rig({ replies: [() => ({}), () => ({ result: {} })] })
    expect(await run(['template', 'edit', name, '--scope', 'personal', '--lang', 'ko'], r.io)).toBe(0)
    expect(r.calls[1]?.body).toMatchObject({ op: 'template', edit: { draft: starter(name, 'ko') } })
    expect(r.calls[1]?.body).not.toHaveProperty('edit.approved')
  },
)
