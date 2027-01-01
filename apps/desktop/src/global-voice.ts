import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, systemPreferences } from 'electron'
import { openExternalLink } from './open-external.js'
import { GlobalVoiceOptions, voiceDefaults, VoiceReply, type VoiceStatus } from '@pitter/protocol'
import { writeJsonAtomic } from './atomic-json.js'
import { macVoice, windowsVoice } from './voice-native.js'
import { voiceSession } from './voice-session.js'
import { voiceHud } from './voice-hud.js'

function read(file: string) {
  try {
    return GlobalVoiceOptions.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return voiceDefaults
  }
}
const mac = process.platform === 'darwin'
const access = () => !mac || systemPreferences.isTrustedAccessibilityClient(false)
const microphone = () => systemPreferences.getMediaAccessStatus('microphone')
const allowed = () => access() && !['denied', 'restricted'].includes(microphone())
/** The screen tells the person when the pane does not open, so a refusal has to come back as one. */
async function openPane(url: string, scheme: string) {
  if (!(await openExternalLink(url, [scheme]))) throw Error('Could not open the privacy settings')
}
function privacy(action: 'access' | 'microphone') {
  // Windows and macOS each open their own privacy pane, which is not a web address.
  if (!mac) return openPane('ms-settings:privacy-microphone', 'ms-settings:')
  if (action === 'access') systemPreferences.isTrustedAccessibilityClient(true)
  const section = action === 'access' ? 'Accessibility' : 'Microphone'
  return openPane(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_' + section,
    'x-apple.systempreferences:',
  )
}

export function installVoice(
  here: string,
  ko: boolean,
  remote: boolean,
  main: () => BrowserWindow | undefined,
  origin: () => string,
) {
  const file = join(app.getPath('userData'), 'global-voice.json')
  let options = remote ? voiceDefaults : read(file)
  let active: ReturnType<typeof voiceSession> | undefined
  let shortcut = ''
  let generation = 0
  const display = voiceHud(here, ko)
  const trusted = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    e.sender === main()?.webContents &&
    e.senderFrame === e.sender.mainFrame &&
    URL.parse(e.senderFrame.url)?.origin === origin()
  const status = (): VoiceStatus => ({
    options,
    access: access(),
    microphone: microphone(),
    registered: !!shortcut && allowed(),
  })
  function stop() {
    generation++
    if (shortcut) globalShortcut.unregister(shortcut)
    shortcut = ''
    active?.dispose()
    active = undefined
  }
  async function register() {
    stop()
    if (!options.enabled || !allowed()) return
    const mine = generation
    try {
      const native = mac
        ? macVoice(join(app.isPackaged ? process.resourcesPath : join(here, 'native'), 'trackpad.node'))
        : await windowsVoice()
      if (generation !== mine) return native.close()
      active = voiceSession(options, {
        native,
        allowed,
        display,
        focused: () =>
          !!BrowserWindow.getFocusedWindow() ||
          !main() ||
          URL.parse(main()?.webContents.getURL() ?? '')?.origin !== origin(),
        send: (command) => {
          const w = main()
          if (w && !w.isDestroyed() && !w.webContents.isDestroyed() && !w.webContents.isCrashed())
            w.webContents.send('voice-command', command)
        },
        escape: (cb) => {
          if (cb) return globalShortcut.register('Escape', cb)
          globalShortcut.unregister('Escape')
          return true
        },
        copy: async (text) => {
          try {
            await clipboard.writeText(text)
            return true
          } catch {
            return false
          }
        },
      })
      const key = 'CommandOrControl+' + options.key
      if (globalShortcut.register(key, active.press)) shortcut = key
      else stop()
    } catch {
      if (mine === generation) stop()
    }
  }
  function confirmRemote(next: GlobalVoiceOptions) {
    return (
      dialog.showMessageBoxSync({
        message:
          next.destination === 'assistant'
            ? ko
              ? '연결된 서버에 오디오를 보내고 확인한 글을 비서 초안에 추가할까요?'
              : 'Send audio to the connected server and add reviewed text to the assistant draft?'
            : ko
              ? '이 서버에 마이크 오디오를 보내고 다른 앱에 글을 입력하도록 허용할까요?'
              : 'Allow this server to receive microphone audio and insert text in other apps?',
        detail: origin() + ' · Ctrl+' + next.key + (next.cloud ? ' · OpenAI' : ''),
        buttons: ko ? ['취소', '허용'] : ['Cancel', 'Allow'],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
  }
  async function save(next: GlobalVoiceOptions) {
    if (next.enabled && (!next.host || !allowed())) {
      display('permissions')
      return status()
    }
    if (remote && next.enabled && !confirmRemote(next)) return status()
    if (!remote) writeJsonAtomic(file, next)
    options = remote ? { ...next, review: true } : next
    await register()
    if (next.enabled && !shortcut) display('failed')
    return status()
  }
  ipcMain.handle('voice-settings', async (e, value: unknown) => {
    if (!trusted(e)) return
    if (value === undefined) return status()
    if (!main()?.isFocused()) return status()
    if (value === 'access' || value === 'microphone') {
      await privacy(value)
      return status()
    }
    const next = GlobalVoiceOptions.safeParse(value)
    if (next.success) return save(next.data)
    return status()
  })
  ipcMain.on('voice-reply', (e, value: unknown) => {
    if (!trusted(e)) return
    const event = VoiceReply.safeParse(value)
    if (event.success) active?.reply(event.data)
  })
  app.on('will-quit', stop)
  if (!remote) void register()
  return {
    enabled: () => !!shortcut && allowed(),
    toggle: () => {
      if (!options.host || !main()) return false
      void save({ ...options, enabled: !shortcut }).catch(() => display('failed'))
      return true
    },
    bind(w: BrowserWindow) {
      const reset = () => {
        active?.cancel()
        if (remote) {
          stop()
          options = voiceDefaults
        }
      }
      w.webContents.on('did-start-navigation', (d) => {
        if (d.isMainFrame && !d.isSameDocument) reset()
      })
      w.webContents.on('render-process-gone', reset)
      w.on('closed', reset)
      w.on('focus', () => active?.cancel())
    },
  }
}
