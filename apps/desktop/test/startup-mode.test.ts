import { desktopNetwork } from '../src/network.js'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { dialog } from 'electron'
import { startupModeItems } from '../src/startup-mode.js'
import { saveRemote, loadRemote, isRemoteMode } from '../src/remote.js'
import { windowsNode, getForkedChildEntryPath } from '../src/extensions/windows-host.js'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/fixture' },
  dialog: { showMessageBox: vi.fn(), showErrorBox: vi.fn() },
}))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
function prepare() {
  vi.stubEnv('PITTER_REMOTE', undefined)
  vi.stubEnv('PITTER_REMOTE_URL', undefined)
  const dir = mkdtempSync(join(tmpdir(), 'desktop-startup-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, file: join(dir, 'remote.json') }
}

test.each([true, false])(
  'startup changes require confirmation and retain the configured origin (remote=%s)',
  async (remote) => {
    const { file } = prepare()
    saveRemote(file, 'https://example.test', remote)
    const original = readFileSync(file, 'utf8')
    const [item] = startupModeItems(remote, file, () => false)
    expect(item!.label).toBe(remote ? 'Run Server on This Computer…' : 'Connect to Another Computer…')
    vi.mocked(dialog.showMessageBox)
      .mockResolvedValueOnce({ response: 1, checkboxChecked: false })
      .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    await item!.click()
    expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ defaultId: 1, cancelId: 1 }))
    expect(readFileSync(file, 'utf8')).toBe(original)
    await item!.click()
    expect(isRemoteMode('win32', {}, file)).toBe(!remote)
    expect(loadRemote(file)).toBe('https://example.test')
  },
)

test('a forced mode hides the switch and an unwritable preference reports a localized error', async () => {
  const { dir, file } = prepare()
  vi.stubEnv('PITTER_REMOTE', '0')
  expect(startupModeItems(false, file, () => true)).toEqual([])
  vi.stubEnv('PITTER_REMOTE', undefined)
  vi.stubEnv('PITTER_REMOTE_URL', 'https://example.test')
  expect(startupModeItems(true, file, () => true)).toEqual([])
  vi.stubEnv('PITTER_REMOTE_URL', undefined)
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false })
  await startupModeItems(false, join(dir, 'missing', 'settings'), () => true)[0]!.click()
  expect(dialog.showErrorBox).toHaveBeenCalledWith('Pitter', '실행 모드를 저장하지 못했습니다.')
})

test('Windows extension helpers resolve beside each other and reject other entry points', () => {
  expect(windowsNode()).toBe(join('/fixture', 'out/native/windows/node.exe'))
  expect(getForkedChildEntryPath('browser-extension-native-host-supervisor-entry.js')).toBe(
    join('/fixture', 'out/native/windows/extension-supervisor.cjs'),
  )
  expect(() => getForkedChildEntryPath('../unknown.js')).toThrow('Unknown extension supervisor')
})

test('proxy changes apply on restart, retaining loopback access and the last valid settings', () => {
  const { file } = prepare()
  const appendSwitch = vi.fn()
  const network = desktopNetwork(file, { appendSwitch })
  const options = {
    electronHttp1CompatibilityMode: true,
    httpProxyUrl: ' HTTPS://Proxy.TEST:443/ ',
    httpProxyBypassRules: '*.test, [::1]:80 ; assets',
  }
  const saved = network.save(options)
  expect(saved).toEqual({
    restart: true,
    settings: { ...options, httpProxyUrl: 'https://proxy.test', httpProxyBypassRules: '*.test;[::1]:80;assets' },
  })
  for (const url of ['http://a@proxy.test', 'https://host:0', 'socks5://host/path', 'http://host:65536']) {
    expect(network.save({ ...options, httpProxyUrl: url })).toBeNull()
  }
  expect(network.save({ ...options, httpProxyBypassRules: '<local>' })).toBeNull()
  expect(network.get()).toEqual(saved)
  expect(appendSwitch).not.toHaveBeenCalled()
  expect(desktopNetwork(file, { appendSwitch }).get()).toEqual({ ...saved, restart: false })
  expect(appendSwitch.mock.calls).toEqual([
    ['disable-http2'],
    ['proxy-server', 'https://proxy.test'],
    ['proxy-bypass-list', 'localhost;127.0.0.1;[::1];*.test;[::1]:80;assets'],
  ])
})
