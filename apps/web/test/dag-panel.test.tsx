import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { DagRun } from '@pitter/protocol'
import { DagPanel } from '../src/workflow/DagPanel.js'
import { createHttpClient } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'

const space = { hostId: 'h', worktreeId: 'tree' }
const run: DagRun = {
  id: 'run',
  kind: 'dag',
  phase: 'draft',
  space,
  workflowId: 'w',
  number: 3,
  startedAt: 0,
  verify: true,
  status: 'waiting',
  steps: {},
  trigger: 'DAG',
  ticketId: null,
  brief: 'Review files',
  waves: [['a'], ['b']],
  tasks: [
    { id: 'a', title: 'First', prompt: 'Check', state: 'waiting', dependsOn: [] },
    { id: 'b', title: 'Second', prompt: 'Confirm', state: 'waiting', dependsOn: ['a'] },
  ],
}
function setup(input: DagRun, lang: 'ko' | 'en' = 'en') {
  const controls = {
    open: vi.fn(),
    act: vi.fn(),
    plan: vi.fn(),
    agents: {
      h: [
        {
          ...space,
          sessionId: 's',
          title: 'work',
          updatedAt: 1,
          status: 'working' as const,
          agent: 'codex',
          lastMessage: 'Checking tests',
        },
      ],
    },
  }
  const view = render(
    <I18nProvider lang={lang}>
      <DagPanel run={input} controls={controls} workflowId="w" spaces={[]} close={vi.fn()} select={vi.fn()} />
    </I18nProvider>,
  )
  return { controls, view }
}
test('draft edits block cycles before approval and submit only task inputs', () => {
  const { controls, view } = setup(run)
  expect(view.container.querySelectorAll('path')).toHaveLength(1)
  const check = screen.getByRole('checkbox', { name: 'b' })
  fireEvent.click(check)
  expect(screen.getByRole('button', { name: 'Run' })).toHaveProperty('disabled', true)
  fireEvent.click(check)
  fireEvent.change(screen.getAllByLabelText('Instructions')[0]!, { target: { value: 'New request' } })
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  expect(controls.act).toHaveBeenCalledWith('run', {
    action: 'start',
    space,
    tasks: [
      { id: 'a', title: 'First', prompt: 'New request', dependsOn: [] },
      { id: 'b', title: 'Second', prompt: 'Confirm', dependsOn: ['a'] },
    ],
  })
})
test('live feed, conversation, dependency graph selection and recovery', () => {
  const { controls, view } = setup({
    ...run,
    phase: 'tasks',
    tasks: [
      { ...run.tasks[0]!, state: 'working', sessionId: 's', ...space },
      { ...run.tasks[1]!, state: 'failed', error: 'No report' },
    ],
  })
  expect(screen.getByText(/Checking tests/)).toBeTruthy()
  fireEvent.click(screen.getByText('Open conversation'))
  expect(controls.open).toHaveBeenCalledWith({ ...space, sessionId: 's' })
  fireEvent.click(view.container.querySelectorAll('.dag-node')[1]!)
  expect(screen.getByRole('alert').textContent).toBe('No report')
  fireEvent.click(screen.getByText('Retry'))
  expect(controls.act).toHaveBeenCalledWith('run', { action: 'retry', taskId: 'b' })
})

test.each([
  ['ko', '태스크 결과 보고가 없습니다.', 'Git 변경 내용을 확인할 수 없습니다.'],
  ['en', 'No task report.', 'Git evidence unavailable.'],
] as const)('shows task failures and Git diagnostics in %s', (lang, message, git) => {
  setup(
    {
      ...run,
      phase: 'tasks',
      tasks: [
        { ...run.tasks[0]!, state: 'failed', error: 'No task report.', diff: 'Git evidence unavailable.' },
        run.tasks[1]!,
      ],
    },
    lang,
  )
  expect(screen.getByRole('alert').textContent).toBe(message)
  expect(screen.getByText(git)).toBeTruthy()
})

test.each([
  ['ko', '실행 전에 태스크 목록과 의존 관계를 확인하세요.'],
  ['en', 'Check the task list and dependencies before running.'],
] as const)('localizes the DAG action route failure on the %s screen', async (lang, message) => {
  setup(run, lang)
  const request = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ code: 'bad_request', message: 'Check the task list and dependencies before running.' }),
        { status: 400 },
      ),
  )
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('WebSocket', class {})
  try {
    const client = createHttpClient('http://127.0.0.1:1', 'test')
    await expect(client.workflows.dag!.act('run/id', { action: 'start', tasks: [] })).rejects.toThrow(message)
    expect(request).toHaveBeenCalledWith(
      'http://127.0.0.1:1/api/v1/runs/run%2Fid/dag',
      expect.objectContaining({ method: 'POST' }),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})
