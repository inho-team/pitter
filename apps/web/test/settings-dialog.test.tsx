import { pick, picker } from './fields.js'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, type HostSummary, type HostUsage } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { StatusBar } from '../src/chrome/StatusBar.js'
import { I18nProvider } from '../src/i18n/index.js'
import { groups, pages } from '../src/settings/settings-pages.js'
import { SettingsDialog, type SettingsSection } from '../src/settings/SettingsDialog.js'
import { TerminalSettings } from '../src/settings/TerminalSettings.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

afterEach(() => {
  delete window.pitter
  sessionStorage.clear()
})

const baseHosts: HostSummary[] = [
  connectedHost({ id: 'mac', name: 'MacBook', isLocal: true, latencyMs: 3 }),
  connectedHost({ id: 'mini', name: 'Mac mini', isLocal: false, latencyMs: 12 }),
]
const macUsage: HostUsage = {
  hostId: 'mac',
  engines: [
    {
      engine: 'claude',
      status: 'ok',
      plan: 'max_5x',
      windows: [
        { kind: 'session', usedPercent: 62.4 },
        { kind: 'weekly', usedPercent: 41 },
      ],
    },
    { engine: 'codex', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 100 }] },
    { engine: 'antigravity', status: 'unavailable', windows: [] },
  ],
}

function rig(opts: { section?: SettingsSection; monthly?: number; device?: boolean; hosts?: HostSummary[] } = {}) {
  const hosts = opts.hosts ?? baseHosts
  const fake = fakeClient({ hosts })
  fake.usage.mac = {
    ...macUsage,
    engines: macUsage.engines.map((e) =>
      e.engine === 'claude'
        ? {
            ...e,
            updatedAt: opts.monthly === undefined ? undefined : Date.now(),
            windows: [...e.windows, { kind: 'monthly', usedPercent: opts.monthly ?? 4 }],
          }
        : e,
    ),
  }
  fake.usage.mini = new Error('accounts.list: 모름')
  const calls = { section: [] as string[], close: 0, pairing: 0, connect: 0, lang: [] as string[] }
  const ui = render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsDialog
          store={createPitterStore(fake.client)}
          section={opts.section ?? 'general'}
          onSection={(s) => calls.section.push(s)}
          onClose={() => calls.close++}
          local={!opts.device}
          version="0.1.0"
          hosts={hosts}
          lang="en"
          onLang={(l) => calls.lang.push(l)}
          client={fake.client}
          onPairing={() => calls.pairing++}
          onConnectRemote={() => calls.connect++}
        />
      </SettingsProvider>
    </I18nProvider>,
  )
  return { fake, calls, ui }
}

const settingsRow = (title: string) => screen.getByText(title).closest<HTMLElement>('.settings-row')!

test('each settings page appears once and project defaults are searchable from the device group', async () => {
  expect(groups.flatMap(([, ids]) => [...ids]).sort()).toEqual(Object.keys(pages).sort())
  const { calls } = rig()
  await flush()
  const projects = screen.getByRole('button', { name: 'Projects' })
  expect(projects.closest('details')?.querySelector('summary')?.textContent).toBe('Devices and projects')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Lead bot' } })
  fireEvent.click(screen.getByRole('button', { name: /Projects.*Lead bot/ }))
  expect(calls.section).toEqual(['projects'])
})

test('general: theme, skin, and language go to settings', async () => {
  const { fake, calls } = rig()
  await flush()
  fireEvent.click(screen.getByText('Light', { selector: 'button' }))
  fireEvent.click(screen.getByText('Blue', { selector: 'button[data-skin-option]' }))
  pick('Language', '한국어', settingsRow('Language'))
  fireEvent.click(screen.getByText(/^(Ctrl\+|⌘ )Enter$/, { selector: 'button' }))
  await flush()
  expect(fake.settingsCalls).toEqual([{ theme: 'light' }, { skin: 'blue' }, { chatSendShortcut: 'mod-enter' }])
  expect(calls.lang).toEqual(['ko'])
  expect(screen.getByText('Light', { selector: 'button' }).getAttribute('aria-pressed')).toBe('true')
})

test('general: restore select changes the phone-size setting on the local screen only', async () => {
  const { fake } = rig()
  await flush()
  pick('Restore phone-size sessions', 'Immediately')
  await flush()
  expect(fake.remoteCalls).toContain('patch:{"keepPhoneSize":false,"restoreMinutes":0}')
})

test('device has no restore row', async () => {
  rig({ device: true })
  await flush()
  expect(screen.queryByRole('button', { name: 'Mobile access' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Restore phone-size sessions/ })).toBeNull()
})

test('menu switches sections', async () => {
  const { calls } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connected AI' }))
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(calls.section).toEqual(['ai', 'notifications'])
})

test('connected AI: cards per host, failing host shows its error only', async () => {
  rig({ section: 'ai' })
  await flush()
  expect(screen.queryByText('Unknown 6')).toBeNull()
  const mac = screen.getByRole('region', { name: 'MacBook' })
  expect(within(mac).getByText('Claude Code')).toBeTruthy()
  expect(within(mac).getByText('5-hour limit')).toBeTruthy()
  expect(within(mac).getByText('62%')).toBeTruthy()
  expect(within(mac).getByText('Monthly limit')).toBeTruthy()
  expect(within(mac).getAllByText(/No run-out estimate yet/).length).toBeGreaterThan(0)
  expect(within(mac).getByText('100%').style.color).toBe('rgb(242, 104, 94)')
  expect(within(mac).getAllByText('Not connected')).toHaveLength(1)
  const mini = screen.getByRole('region', { name: 'Mac mini' })
  expect(within(mini).queryByText(/accounts\.list/)).toBeNull()
  expect(within(mini).getByText('Could not load usage. Try refreshing.')).toBeTruthy()
})

test('connected AI: usage checkboxes patch settings', async () => {
  const { fake } = rig({ section: 'ai' })
  await flush()
  fireEvent.click(screen.getByLabelText('Stop assigning new work when 50% of the weekly limit is left'))
  await flush()
  expect(fake.settingsCalls).toEqual([{ usage: { stopAt50: true } }])
})

/** Picks from the + menu in the header. */
const addDevice = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add a device' }))
  fireEvent.click(screen.getByRole('menuitem', { name }))
}
const closeDevice = async (dialog: { getByRole: typeof screen.getByRole }) => {
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  await act(() => new Promise((r) => setTimeout(r, 300)))
}
/** Presses a device in the list, which opens its dialog. */
const openDevice = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^(This computer · )?${name}`) }))
  await flush()
  return within(screen.getByRole('dialog', { name }))
}

test('daemons: hosts with latency and pairing buttons', async () => {
  const { calls } = rig({ section: 'daemons' })
  await flush()
  expect(screen.getByText('Running')).toBeTruthy()
  expect(screen.getByText('Connected')).toBeTruthy()
  // The list only says the state. Nothing can be changed by accident there.
  expect(screen.queryByRole('checkbox')).toBeNull()
  const mac = await openDevice('MacBook')
  expect(mac.getByRole('checkbox', { name: 'Allow app control' })).toBeTruthy()
  await closeDevice(mac)
  const mini = await openDevice('Mac mini')
  expect(mini.queryByRole('checkbox', { name: 'Allow app control' })).toBeNull()
  expect(mini.getByText('You can turn this on only in Pitter settings on this computer.')).toBeTruthy()
  await closeDevice(mini)
  addDevice('Show pairing QR')
  addDevice('Connect remote computer')
  expect([calls.pairing, calls.connect]).toEqual([1, 1])
})

test('daemons on a device: states are visible, managing needs an unlock', async () => {
  const { fake, calls } = rig({ section: 'daemons', device: true })
  await flush()
  expect(screen.getByText('Mac mini')).toBeTruthy()
  const locked = () => {
    expect(screen.queryByRole('button', { name: 'Add a device' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Mac mini/ })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  }
  locked()
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to manage' }))
  act(() => fake.client.unlock.gate.answer(false))
  await flush()
  locked()
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to manage' }))
  act(() => {
    fake.client.unlock.gate.save('token')
    fake.client.unlock.gate.answer(true)
  })
  await flush()
  const mini = await openDevice('Mac mini')
  expect(mini.getByRole('button', { name: 'Connect Pitter background app' })).toBeTruthy()
  expect(mini.getByText('App control')).toBeTruthy()
  await closeDevice(mini)
  fireEvent.click(screen.getByRole('button', { name: 'Add a device' }))
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'Add a computer with a code',
    'Show pairing QR',
  ])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Show pairing QR' }))
  expect(calls.pairing).toBe(1)
})

test('daemons: add a computer without a previous host and retry a rejected code', async () => {
  const { fake } = rig({ section: 'daemons', hosts: [] })
  const register = vi
    .spyOn(fake.client.daemon, 'register')
    .mockRejectedValueOnce(new ApiFailure({ code: 'daemon_bad_code', message: 'private server text' }))
  const link = vi.spyOn(fake.client.daemon, 'link')
  addDevice('Add a computer with a code')
  const name = screen.getByLabelText<HTMLInputElement>('Computer name')
  const code = screen.getByLabelText<HTMLInputElement>('Pairing code')
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Add computer' })
  expect(submit.disabled).toBe(true)
  fireEvent.change(name, { target: { value: ' Studio PC ' } })
  expect(submit.disabled).toBe(true)
  fireEvent.change(code, { target: { value: ' invalid ' } })
  fireEvent.click(submit)
  await flush()
  expect(register).toHaveBeenCalledWith('Studio PC', 'invalid')
  expect(screen.getByRole('alert').textContent).toBe('This is not a Pitter background app pairing code.')
  expect(name.value).toBe(' Studio PC ')
  expect(code.value).toBe('')
  fireEvent.change(code, { target: { value: ' krill-daemon://x/y ' } })
  fireEvent.click(submit)
  await flush()
  expect(register).toHaveBeenLastCalledWith('Studio PC', 'krill-daemon://x/y')
  expect(link).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Pairing code')).toBeNull()
})

test('notifications: toggles patch the notify group', async () => {
  const { fake } = rig({ section: 'notifications' })
  await flush()
  const dnd = screen.getByLabelText('Do not disturb') as HTMLInputElement
  expect(dnd.checked).toBe(DEFAULT_SETTINGS.notify.dnd)
  fireEvent.click(dnd)
  await flush()
  expect(fake.settingsCalls).toEqual([{ notify: { dnd: true } }])
  fireEvent.change(screen.getByLabelText('Quiet hours start'), { target: { value: '21:45' } })
  await flush()
  fireEvent.click(screen.getByLabelText('Mon'))
  await flush()
  expect(fake.settingsCalls.at(-1)).toEqual({
    notify: { quiet: { from: '21:45', until: '08:00', days: [0, 2, 3, 4, 5, 6] } },
  })
  fireEvent.click(screen.getByLabelText(/Also allow urgent/))
  await flush()
  expect(fake.settingsCalls.at(-1)).toEqual({ notify: { urgent: true } })
})

function bar(usage?: HostUsage) {
  const calls = { usage: 0, refresh: 0, daemons: 0 }
  render(
    <I18nProvider lang="en">
      <StatusBar
        remoteConnected={2}
        showUsage
        usage={usage}
        updatedAt={Date.now() - 60_000}
        onUsage={() => calls.usage++}
        onRefresh={() => calls.refresh++}
        onDaemons={() => calls.daemons++}
      />
    </I18nProvider>,
  )
  return calls
}

test('status bar chips: rounded first window, red at 80%', () => {
  const calls = bar(macUsage)
  const c = screen.getByRole('button', { name: /^Claude Code/ })
  expect(c.textContent).toBe('62%')
  expect(c.getAttribute('title')).toBe('Claude Code · 5-hour limit 62% · Weekly limit 41%')
  expect(
    screen
      .getByRole('button', { name: /^Codex/ })
      .querySelector('[data-pct]')
      ?.getAttribute('style'),
  ).toContain('var(--redtext)')
  fireEvent.click(c)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh usage · updated 1m ago' }))
  fireEvent.click(screen.getByLabelText('2 remote devices connected'))
  expect(calls).toEqual({ usage: 1, refresh: 1, daemons: 1 })
})

test('화면 보기: 로컬 창에서는 켜기 단추가 있고, 폰 창에서는 잠금을 풀기 전까지 상태만 보인다', async () => {
  const withScreen = [
    baseHosts[0]!,
    connectedHost({
      id: 'mini',
      name: 'Mac mini',
      isLocal: false,
      daemon: { state: 'connected', terminals: false, screen: { enabled: false } },
    }),
  ]
  const { ui } = rig({ section: 'daemons', hosts: withScreen })
  await flush()
  const mini = await openDevice('Mac mini')
  expect(mini.getByRole<HTMLInputElement>('checkbox', { name: 'Screen viewing' }).checked).toBe(false)
  ui.unmount()
  const phone = rig({ section: 'daemons', device: true, hosts: withScreen })
  await flush()
  expect(screen.getByText('Screen viewing · off')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Mac mini/ })).toBeNull()
  // 잠금을 풀면 맥 창과 같이 켜고 끈다.
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to manage' }))
  act(() => {
    phone.fake.client.unlock.gate.save('t')
    phone.fake.client.unlock.gate.answer(true)
  })
  await flush()
  const unlocked = await openDevice('Mac mini')
  expect(unlocked.getByRole<HTMLInputElement>('checkbox', { name: 'Screen viewing' }).disabled).toBe(false)
})

test.each([
  ['Terminal font', 'D2Coding · 17', { terminalFont: 'd2coding', terminalSize: 17 }],
  ['Scrollback', '10,000 lines', { scrollback: 10000 }],
] as const)('saves the terminal setting %s', async (title, option, expected) => {
  const fake = fakeClient()
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={[]} notify={() => {}}>
        <TerminalSettings />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(picker(title, settingsRow(title)))
  // The font list has 25 sizes per family. Avoid computing every option name in jsdom.
  const label = within(screen.getByRole('listbox')).getByText(option)
  const item = label.closest<HTMLElement>('[role="option"]')!
  fireEvent.click(item)
  await flush()
  expect(fake.settingsCalls).toEqual([expected])
  expect(fake.settings).toMatchObject(expected)
})

test('daemons: a banner shows only while an update can be installed and opens that computer', async () => {
  const withUpdate = (update?: 'available' | 'manual') => [
    baseHosts[0]!,
    connectedHost({
      id: 'win',
      name: 'Windows PC',
      isLocal: false,
      daemon: { state: 'connected', ...(update ? { update } : {}) },
    }),
  ]
  const none = rig({ section: 'daemons', hosts: withUpdate('manual') })
  await flush()
  expect(screen.queryByRole('button', { name: /^Update available for/ })).toBeNull()
  // Nothing to press here, so the row says it instead.
  expect(screen.getByText('Update available')).toBeTruthy()
  none.ui.unmount()
  rig({ section: 'daemons', hosts: withUpdate('available') })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Update available for Windows PC' }))
  await flush()
  expect(
    within(screen.getByRole('dialog', { name: 'Windows PC' })).getByRole('button', { name: 'Update' }),
  ).toBeTruthy()
})

test('saves both cursor settings', async () => {
  const { fake } = rig({ section: 'terminal' })
  await flush()
  fireEvent.click(within(settingsRow('Cursor shape')).getByRole('button', { name: 'Bar' }))
  fireEvent.click(
    within(settingsRow('Blink the active cursor')).getByRole('checkbox', { name: 'Blink the active cursor' }),
  )
  await flush()
  expect(fake.settings).toMatchObject({ cursorStyle: 'bar', cursorBlink: false })
})

test('검색은 두 언어를 지원하고 Esc로 먼저 검색을 지운다', async () => {
  const { calls } = rig()
  await flush()
  const search = screen.getByRole<HTMLInputElement>('searchbox')
  fireEvent.change(search, { target: { value: 'xyzxyz' } })
  expect(screen.getByRole('status').textContent).toBe('No matching settings')
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(search.value).toBe('')
  expect(calls.close).toBe(0)
  fireEvent.change(search, { target: { value: '커서' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(calls.section).toEqual(['terminal'])
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(calls.close).toBe(1)
})

test('the footer reports the daemon independently of the Orca connection', async () => {
  const { ui } = rig({ section: 'daemons' })
  await flush()
  expect(screen.getByText(/no background app connected/)).toBeTruthy()
  ui.unmount()
  rig({
    section: 'daemons',
    hosts: [
      connectedHost({ state: 'disconnected', appVersion: '1.4.400', daemon: { state: 'connected', terminals: false } }),
    ],
  })
  await flush()
  expect(screen.getByText('background app connected')).toBeTruthy()
  expect(screen.queryByText(/0\.1\.0|1\.4\.400/)).toBeNull()
})

test('desktop switches tracks, warns about Rosetta and renders release notes as text', async () => {
  const { defaultDesktopOptions } = await import('@pitter/protocol')
  const state = {
    options: defaultDesktopOptions,
    canCheck: true,
    rosetta: true,
    update: {
      version: '1.0.0',
      ready: false,
      notes: [{ version: '1.0.0', body: '<script>example</script>', name: 'Preview', published: '2026-12-25' }],
    },
  }
  window.pitter = {
    desktopOptions: {
      get: async () => state,
      patch: async (patch: Partial<typeof defaultDesktopOptions>) => ({
        ...state,
        options: { ...defaultDesktopOptions, ...patch },
        update: undefined,
      }),
    },
  } as unknown as typeof window.pitter
  rig({ section: 'desktop' })
  await flush()
  screen.getByText(/Rosetta/)
  screen.getByText('<script>example</script>')
  pick('Update track', 'Nightly')
  await flush()
  screen.getByText(/Nightly builds arrive/)
  expect(screen.queryByText('<script>example</script>')).toBeNull()
  pick('Update track', 'Stable')
  await flush()
  expect(screen.queryByText(/Nightly builds arrive/)).toBeNull()
  expect(screen.queryByText(/after 10 minutes without use/)).toBeNull()
  pick('Pitter updates', 'Install when idle')
  await flush()
  screen.getByText(/after 10 minutes without use/)
  const linked = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Update linked computers' })
  expect(linked.checked).toBe(false)
  fireEvent.click(linked)
  await flush()
  expect(linked.checked).toBe(true)
})

test('changing the fallback engine clears model IDs from the previous engine', async () => {
  rig({ section: 'ai' })
  await flush()
  const name = 'Try another model on the same engine first'
  fireEvent.click(screen.getByRole('checkbox', { name }))
  const from = screen.getByLabelText<HTMLInputElement>('Current model ID')
  const to = screen.getByLabelText<HTMLInputElement>('Fallback model ID')
  fireEvent.change(from, { target: { value: 'opus' } })
  fireEvent.change(to, { target: { value: 'haiku' } })
  fireEvent.change(screen.getByRole('combobox', { name }), { target: { value: 'antigravity' } })
  expect(from.value).toBe('')
  expect(to.value).toBe('')
})

test('the dashboard requires renewed consent after reordering providers', async () => {
  const { fake } = rig({ section: 'ai' })
  await flush()
  const consent = screen.getByLabelText(/I allow Pitter/)
  expect((consent as HTMLInputElement).checked).toBe(false)
  fireEvent.click(consent)
  fireEvent.change(screen.getByLabelText('Engine order 1'), { target: { value: 'codex' } })
  expect((consent as HTMLInputElement).checked).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Save thresholds and permissions' }))
  await flush()
  expect(fake.settingsCalls).toContainEqual({
    usage: {
      routing: {
        session: 90,
        weekly: 85,
        order: ['codex', 'claude', 'antigravity'],
        consent: false,
        notify: true,
      },
    },
  })
})

test.each([
  [95, 'Ready 1'],
  [100, 'Exhausted 1'],
] as const)('monthly usage at %i follows the server limit', async (monthly, label) => {
  rig({ section: 'history', monthly })
  await flush()
  expect(screen.getByText(label)).toBeTruthy()
})

test('setup keeps phone pairing optional and reachable before adding a project or a device', async () => {
  const { calls } = rig({ section: 'guide', hosts: [] })
  fireEvent.click(await screen.findByRole('button', { name: 'Connect a phone' }))
  expect(calls.section).toEqual(['mobileAccess'])
})
