import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { GameStudio } from '../src/studio/GameStudio.js'
import { I18nProvider } from '../src/i18n/index.js'

function open(panel: string, name: string, text: string) {
  const file = new File([text], name)
  // jsdom does not yet implement Blob.text().
  Object.defineProperty(file, 'text', { value: async () => text })
  fireEvent.change(screen.getByLabelText(panel, { selector: 'input' }), { target: { files: [file] } })
}

test('inspects a Play Mode export, filters components, and rejects a private bridge descriptor', async () => {
  render(<GameStudio />)
  open(
    'Hierarchy',
    'scene.json',
    JSON.stringify({
      scene: 'Arena',
      playing: true,
      nodes: [
        { id: 1, parent: 0, name: 'Player', components: ['Transform'] },
        { id: 2, parent: 1, name: 'Foot', components: ['BoxCollider'] },
      ],
    }),
  )
  await screen.findByText(/Arena · 2 · Play Mode/)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'collider' } })
  expect(screen.getByText('BoxCollider')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Player' })).toBeNull()
  open('Hierarchy', 'bridge.json', '{"token":"private-value"}')
  await screen.findByRole('alert')
  expect(screen.queryByText(/private-value/)).toBeNull()
  expect(screen.getByText('BoxCollider')).toBeTruthy()
})

test('opens NUnit failures in Korean with redacted details', async () => {
  render(
    <I18nProvider lang="ko">
      <GameStudio />
    </I18nProvider>,
  )
  open(
    '테스트 결과',
    'results.xml',
    '<test-run passed="2" failed="1"><test-case name="Jump" result="Failed"><message>token=secret</message></test-case></test-run>',
  )
  await screen.findByText('실패 1')
  fireEvent.click(screen.getByText('Jump'))
  expect(screen.getByText('[redacted]')).toBeTruthy()
})

test('the local desktop uses only the selected project and shows confirmed play mode and hierarchy', async () => {
  const previous = window.pitter
  const commands: string[] = []
  window.pitter = {
    sessionToken: '',
    appVersion: 'test',
    platform: 'darwin',
    unity: async (action) => {
      commands.push(action)
      const base = { project: '/selected/Unity', version: '2022.3.1f1' }
      if (action === 'enter') return { ...base, playing: true }
      if (action === 'hierarchy')
        return { ...base, nodes: [{ id: 1, parent: 0, components: ['Transform'], name: 'World' }] }
      return base
    },
  }
  try {
    render(<GameStudio />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose Unity project' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enter Play Mode' }))
    await screen.findByText('Play Mode')
    fireEvent.click(screen.getByRole('button', { name: 'Read hierarchy' }))
    await screen.findByText('Transform')
    expect(commands).toEqual(['choose', 'enter', 'hierarchy'])
  } finally {
    window.pitter = previous
  }
})

test('shows local agent results on mount and refreshes without invoking another operation', async () => {
  const previous = window.pitter
  let refresh = () => {}
  let playing = false
  window.pitter = {
    sessionToken: '',
    appVersion: 'test',
    platform: 'darwin',
    unity: async () => {
      throw new Error('Unexpected request')
    },
    unitySnapshot: async () => ({
      project: '/selected/Unity',
      version: '6000.3.31f1',
      playing,
      agent: { operation: playing ? 'play enter' : 'play exit', status: 'done' },
    }),
    onUnityChange: (cb) => {
      refresh = cb
      return () => {}
    },
  }
  try {
    render(<GameStudio />)
    await screen.findByText(/CLI · play exit/)
    playing = true
    refresh()
    await screen.findByText(/CLI · play enter/)
    expect(screen.getByText('Play Mode')).toBeTruthy()
  } finally {
    window.pitter = previous
  }
})

test('a build that failed points to the console on the same screen', async () => {
  const previous = window.pitter
  const logs = [{ level: 'error' as const, message: 'Missing scene', at: 1 }]
  const build = { target: 'WebGL' as const, ok: false, outputPath: 'Builds/WebGL', durationMs: 1, console: logs }
  window.pitter = {
    sessionToken: '',
    appVersion: 'test',
    platform: 'darwin',
    unity: async () => null,
    unitySnapshot: async () => ({ project: '/selected/Unity', version: '6000.3.31f1', build, logs }),
  }
  try {
    render(<GameStudio />)
    const message = await screen.findByText(/Could not build\. Check the console below for the cause\./)
    const log = screen.getByText(/Missing scene/)
    expect(message.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  } finally {
    window.pitter = previous
  }
})
