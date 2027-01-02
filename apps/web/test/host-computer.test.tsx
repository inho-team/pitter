import type { HostComputer as Status } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createUnlockGate, sendAdmin } from '../src/admin/unlock.js'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { HostComputer } from '../src/settings/HostComputer.js'
import { connectedHost } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function rig(status: Status, { isLocal = true, local = true, unread = undefined as Error | undefined } = {}) {
  const state: { status: Status; fail?: Error; unread?: Error } = { status, ...(unread ? { unread } : {}) }
  const calls: string[] = []
  const did = (s: string) => {
    calls.push(s)
    if (state.fail) throw state.fail
  }
  const api = {
    policies: async () => ({ apps: [], rules: [] }),
    policy: async () => {},
    status: async () => {
      if (state.unread) throw state.unread
      return state.status
    },
    enable: async (id: string) => {
      did(`on ${id}`)
      return { on: true }
    },
    disable: async (id: string) => (did(`off ${id}`), (state.status = { on: false }), {}),
  }
  render(
    <I18nProvider lang="ko">
      <HostComputer local={local} host={connectedHost({ isLocal })} api={api} />
    </I18nProvider>,
  )
  await flush()
  return { state, calls }
}
const box = () => screen.getByRole('checkbox', { name: '앱 조작 허용' }) as HTMLInputElement
/** Shown instead of the switch where it cannot be turned on. */
const fixedOff = () => {
  expect(screen.queryByRole('checkbox', { name: '앱 조작 허용' })).toBeNull()
  expect(screen.getByText('꺼짐')).toBeTruthy()
  expect(screen.getByText('이 컴퓨터의 Pitter 설정에서만 켤 수 있어요.')).toBeTruthy()
}
const press = async (el: HTMLElement) => {
  fireEvent.click(el)
  await flush()
}

test('this computer turns on and off with just the switch', async () => {
  const t = await rig({ on: false }, { isLocal: true })
  expect(box().checked).toBe(false)
  await press(box())
  expect(box().checked).toBe(true)
  await press(box())
  expect(box().checked).toBe(false)
  expect(t.calls).toEqual(['on h1', 'off h1'])
})

test.each([{ isLocal: false }, { local: false }])('cannot grant control remotely %j', async (options) => {
  const t = await rig({ on: false }, options)
  fixedOff()
  expect(document.querySelector('input[type=password]')).toBeNull()
  expect(screen.queryAllByRole('textbox').map((field) => field.getAttribute('aria-label'))).toEqual(
    options.isLocal === false ? [] : ['앱 식별자'],
  )
  expect(screen.queryByText('앱 권한') !== null).toBe(options.isLocal !== false)
  expect(t.calls).toEqual([])
})

test('remote clients can stop control but cannot turn it back on', async () => {
  const t = await rig({ on: true }, { local: false })
  expect(screen.getByText('앱 권한')).toBeTruthy()
  await press(box())
  expect(screen.getByText('앱 권한')).toBeTruthy()
  fixedOff()
  expect(t.calls).toEqual(['off h1'])
})

test('says so when a permission is missing or it is unavailable', async () => {
  await rig({ on: true, missing: ['accessibility', 'screenshots'] })
  expect(screen.getByText(/손쉬운 사용, 화면 기록/).textContent).toContain('시스템 설정')
})

test('when it is on but unreachable, shows the reason', async () => {
  await rig({ on: true, error: 'The control connection was revoked.' })
  expect(box().checked).toBe(true)
  expect(screen.getByText(/The control connection was revoked/)).toBeTruthy()
})

/** The error from cancelling in the unlock dialog. */
async function declined(): Promise<Error> {
  const gate = { ...createUnlockGate(sessionStorage), ask: async () => false }
  return sendAdmin(gate, async () => {
    throw new ApiFailure({ code: 'locked', message: 'Locked.' })
  }).then(
    () => expect.unreachable(),
    (e: Error) => e,
  )
}

test('cancelling the unlock shows no error, and pressing reads again', async () => {
  const t = await rig({ on: true }, { unread: await declined() })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(false)
  delete t.state.unread
  await press(box())
  // Does not turn it on or off without knowing the state.
  expect(t.calls).toEqual([])
  expect(box().checked).toBe(true)
  t.state.fail = await declined()
  await press(box())
  expect(t.calls).toEqual(['off h1'])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box().checked).toBe(true)
})

test.each([true, false])('edit and remove a temporary policy with app control off (local %s)', async (local) => {
  const policy = vi.fn(async () => {})
  const api = {
    policy,
    policies: async () => ({
      apps: [],
      rules: [{ appId: 'com.example.app', mode: 'exec-allow' as const, until: Date.now() + 60000 }],
    }),
    status: async () => ({ on: false }),
    enable: async () => ({ on: true }),
    disable: async () => ({}),
  }
  render(
    <I18nProvider lang="ko">
      <HostComputer local={local} host={connectedHost()} api={api} />
    </I18nProvider>,
  )
  await flush()
  if (local) expect(box().disabled).toBe(false)
  else fixedOff()
  await press(screen.getByText('앱 권한'))
  await press(await screen.findByText(/com.example.app/))
  await press(screen.getByText('권한 저장'))
  expect(policy).toHaveBeenCalledWith('h1', { mode: 'exec-allow', minutes: 30, appId: 'com.example.app' })
  await press(screen.getByText('삭제'))
  expect(policy).toHaveBeenCalledWith('h1', { mode: 'remove', appId: 'com.example.app' })
})
