import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { starter } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, worktree } from './helpers.js'

test('a refused proposal never sends an edit', async () => {
  const r = rig({ reply: {} })
  r.io.confirm = async () => false
  expect(await run(['template', 'edit', 'handoff', '--scope', 'personal', '--lang', 'ko'], r.io)).toBe(3)
  expect(r.calls.map((c) => c.method)).toEqual(['POST'])
  expect(r.err()).toContain('인계')
})
test('editing and resetting require confirmation and distinguish empty from absent', async () => {
  for (const action of ['edit', 'reset']) {
    const r = rig({ replies: [() => ({ worktree }), () => ({}), () => ({})] })
    const file = join(r.dir, 'empty.md')
    writeFileSync(file, '')
    r.io.confirm = async (phrase) => phrase === action + ' workspace handoff'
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
      method: 'PATCH',
      body: {
        scope: 'workspace',
        target: { host: worktree.hostId, worktree: worktree.id },
        approved: true,
        previous: null,
        draft: action === 'reset' ? null : { language: 'ko', style: 'brief', body: '' },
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
  expect(JSON.parse(list.out())).toHaveLength(4)
})

test('all four drafts have shorter English and Korean variants', () => {
  for (const name of ['task_request', 'completion_report', 'pr_body', 'handoff'] as const) {
    for (const lang of ['en', 'ko'] as const) {
      const short = starter(name, lang, 'brief').body
      expect(short.length).toBeGreaterThan(0)
      expect(short.length).toBeLessThan(starter(name, lang).body.length)
      expect(/[가-힣]/.test(short)).toBe(lang === 'ko')
    }
  }
})
