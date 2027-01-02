// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, test, expect, vi } from 'vitest'
import type { DebugRequest, DebugReply, DebugRun, DebugProfile } from '@pitter/protocol'
import { Network } from '../src/logs/DebugTools.js'
import { ProjectRuns } from '../src/logs/ProjectRuns.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { LogPane } from '../src/logs/LogPane.js'
import { connectedHost, sampleTree, fakeClient } from './fake-client.js'

afterEach(cleanup)
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
const profile: DebugProfile = { id: 'app', label: 'Demo', program: 'app.js', kind: 'node', args: [], digest: 'one' }
const at = '2026-01-01T09:01:00Z'

test('inspect a paused run, prepare a draft, then retry with the current project version', async () => {
  const store = createPitterStore(fakeClient().client)
  const draft = vi.spyOn(store, 'draftAssistant').mockReturnValue(true)
  const runs: DebugRun[] = []
  let digest = 'one'
  const debug = vi.fn(async (req: DebugRequest): Promise<DebugReply> => {
    switch (req.op) {
      case 'list':
        return { profiles: [{ ...profile, digest }], runs: [...runs] }
      case 'start': {
        const run: DebugRun = {
          id: 'run' + runs.length,
          project: req.project,
          profile,
          phase: 'paused',
          generation: 2,
          frames: [
            { file: 'app.js', line: 3, name: 'show', locals: { user: 'null' } },
            { file: 'app.js', line: 8, name: 'main', locals: { age: '22' } },
          ],
          startedAt: at,
          breakpoint: req.breakpoint,
          parent: req.parent,
        }
        runs.unshift(run)
        return { run }
      }
      case 'read':
        return {
          run: runs.find((r) => r.id === req.id),
          lines: req.after
            ? []
            : [
                { seq: 1, at, channel: 'stdout', text: 'ready' },
                { seq: 2, at, channel: 'stderr', text: 'failure', location: { file: 'other.js', line: 4 } },
              ],
        }
      case 'source':
        return { source: { file: req.file, digest, first: req.line, lines: ['code ' + req.line] } }
      case 'control':
        runs[0] = { ...runs[0]!, phase: 'ended', code: 1, frames: [], generation: 3 }
        return {}
      default:
        throw new Error()
    }
  })
  render(<ProjectRuns active project="project" debug={debug} store={store} />)
  fireEvent.change(await screen.findByLabelText('Breakpoint line'), { target: { value: '3' } })
  await click('Debug')
  expect(await screen.findByText('null')).toBeTruthy()
  expect(debug).toHaveBeenCalledWith({
    op: 'start',
    profile: 'app',
    digest: 'one',
    project: 'project',
    breakpoint: { file: 'app.js', line: 3 },
  })
  await click(/main ·/)
  expect(await screen.findByText('22')).toBeTruthy()
  await click('Standard error only')
  expect(screen.queryByText('ready')).toBeNull()
  await click('other.js:4')
  expect(await screen.findByText('code 4')).toBeTruthy()
  await click('Draft a question for the assistant')
  expect(draft.mock.calls[0]?.[0]).toContain("pitter debug source 'project' 'run0' 'other.js' 4")
  expect(draft.mock.calls[0]?.[0]).not.toContain('ready')
  await click('Continue')
  expect(debug).toHaveBeenCalledWith({
    op: 'control',
    action: 'continue',
    generation: 2,
    id: 'run0',
    project: 'project',
  })
  digest = 'two'
  await click('Run again')
  expect(await screen.findByText('ready')).toBeTruthy()
  expect(debug).toHaveBeenCalledWith(expect.objectContaining({ op: 'start', parent: 'run0', digest: 'two' }))
  await click(/Previous run/)
  expect(await screen.findByText('Run again')).toBeTruthy()
})

test('record and stop requests on the chosen browser tab', async () => {
  let active = false
  const debug = vi.fn(async (req: DebugRequest) => {
    if (req.op !== 'network') throw new Error()
    if (req.action !== 'read') active = req.action === 'start'
    return {
      active,
      network:
        active || req.action === 'stop'
          ? [{ method: 'GET', origin: 'https://example.org', status: 200, durationMs: 15 }]
          : [],
    }
  })
  render(<Network active page="tab" debug={debug} />)
  await waitFor(() => expect((screen.getByText('Record requests') as HTMLButtonElement).disabled).toBe(false))
  await click('Record requests')
  expect(await screen.findByText('https://example.org')).toBeTruthy()
  await click('Stop recording')
  expect(debug).toHaveBeenCalledWith({ op: 'network', page: 'tab', action: 'stop' })
  await click('Refresh')
  expect(await screen.findByText('https://example.org')).toBeTruthy()
})

test('only local desktop logs offer a run; wait for the person to open that view', async () => {
  const { client } = fakeClient({
    hosts: [connectedHost(), connectedHost({ id: 'h2', isLocal: false })],
    trees: { h1: sampleTree, h2: sampleTree },
  })
  const debug = vi.fn(async () => ({ profiles: [profile] }))
  client.debug = debug
  const store = createPitterStore(client)
  store.start()
  const tab = { kind: 'log', source: { kind: 'app' }, id: 'app', title: 'Logs' } as const
  const ui = render(<LogPane store={store} tab={tab} active />)
  expect(screen.queryByText('Run and debug')).toBeNull()
  ui.rerender(<LogPane store={store} tab={tab} active local />)
  expect(debug).not.toHaveBeenCalled()
  await click('Run and debug')
  expect(await screen.findByText('Demo')).toBeTruthy()
  expect(debug).toHaveBeenCalledWith({ op: 'list', project: 'wt-main' })
  const project = screen.getByLabelText('Project and branch') as HTMLSelectElement
  expect(project.options.length).toBe(2)
  fireEvent.change(project, { target: { value: 'wt-tabs' } })
  await waitFor(() => expect(debug).toHaveBeenCalledWith({ op: 'list', project: 'wt-tabs' }))
})

test('writes run and output times in the app language', async () => {
  const run: DebugRun = {
    id: 'run',
    project: 'project',
    profile,
    phase: 'ended',
    code: 0,
    generation: 1,
    frames: [],
    startedAt: new Date(2026, 0, 2, 15, 4, 5).toISOString(),
  }
  const debug = async (req: DebugRequest): Promise<DebugReply> =>
    req.op === 'list'
      ? { profiles: [profile], runs: [run] }
      : { run, lines: [{ seq: 1, at: run.startedAt, channel: 'stdout', text: 'ready' }] }
  render(
    <I18nProvider lang="ko">
      <ProjectRuns active project="project" debug={debug} store={createPitterStore(fakeClient().client)} />
    </I18nProvider>,
  )
  expect(await screen.findByText('오후 3:04:05')).toBeTruthy()
  expect(screen.getByRole('option', { name: new RegExp(new Date(run.startedAt).toLocaleString('ko')) })).toBeTruthy()
})
