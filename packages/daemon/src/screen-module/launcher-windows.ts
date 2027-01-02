import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { encodeDeviceFrame } from '@pitter/protocol'
import { systemRoot } from '../env.js'
import { screenEndpoint, type ScreenLauncher } from './hub.js'
import { ScreenSetting } from './setting.js'
import { encodeWire, MAX_WIRE_BYTES, WireReader } from './wire.js'
import { windowsForm } from './windows-form.js'

const virtualKeys = new Map(
  Object.entries({
    Lang1: 21,
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    NumpadEnter: 13,
    ShiftLeft: 16,
    ShiftRight: 16,
    ControlLeft: 17,
    ControlRight: 17,
    AltLeft: 18,
    AltRight: 18,
    CapsLock: 20,
    Escape: 27,
    Space: 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Insert: 45,
    Delete: 46,
    MetaLeft: 91,
    MetaRight: 91,
    Semicolon: 186,
    Equal: 187,
    Comma: 188,
    Minus: 189,
    Period: 190,
    Slash: 191,
    Backquote: 192,
    BracketLeft: 219,
    Backslash: 220,
    BracketRight: 221,
    Quote: 222,
    IntlBackslash: 226,
  }),
)
export function windowsKey(code: string) {
  if (/^(Key[A-Z]|Digit[0-9])$/.test(code)) return code.charCodeAt(code.length - 1)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return 111 + Number(code.slice(1))
  if (/^Numpad[0-9]$/.test(code)) return 96 + Number(code.slice(-1))
  return virtualKeys.get(code)
}

// The helper never receives a pairing token. Connect to the existing screen hub
// in this process and pass validated input as JSON, never as script text.
export function windowsLauncher(dir: string): ScreenLauncher {
  let stop: (() => Promise<void>) | undefined
  return {
    localConsent: true,
    async start() {
      const token = readFileSync(join(dir, 'screen-token'), 'utf8')
      const socket = connect(screenEndpoint(dir))
      const reader = new WireReader()
      const exe = join(systemRoot(), 'System32/WindowsPowerShell/v1.0/powershell.exe')
      const child = spawn(
        exe,
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-EncodedCommand',
          Buffer.from(windowsForm, 'utf16le').toString('base64'),
        ],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
      )
      const finished = new Promise<void>((resolve) =>
        child.once('close', () => {
          socket.destroy()
          resolve()
        }),
      )
      let closing = false
      stop = async () => {
        if (!closing) {
          closing = true
          socket.destroy()
          child.stdin.end()
          const timer = setTimeout(() => child.kill(), 2500)
          void finished.then(() => clearTimeout(timer))
        }
        await finished
      }
      const finish = stop
      socket.on('error', () => void finish())
      socket.on('close', () => void finish())
      child.on('error', () => void finish())
      child.stdin.on('error', () => void finish())
      const send = (message: object) => socket.write(encodeWire(1, Buffer.from(JSON.stringify(message))))
      send({ type: 'auth', token })
      let width = 0,
        height = 0,
        control = false
      socket.on('data', (chunk) => {
        try {
          for (const { body } of reader.push(chunk)) {
            const m = JSON.parse(body.toString())
            if (m.type === 'key') {
              m.vk = windowsKey(m.code)
              if (!m.vk) continue
            }
            if (!control && !['start', 'hold', 'release'].includes(m.type)) continue
            if (child.stdin.writableLength > 65536) return void finish()
            child.stdin.write(JSON.stringify(m) + '\n')
          }
        } catch {
          void finish()
        }
      })
      let masked = 0
      const hello = () =>
        send({ type: 'hello', v: 1, screen: true, input: control, width, height, privacy: true, masked })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        if (closing) return
        if (line === 'stop') {
          control = false
          try {
            new ScreenSetting(dir).set(false)
          } catch {
            socket.destroy()
          }
          return
        }
        if (/^masked [0-9]+$/.test(line)) {
          masked = Number(line.slice(7))
          hello()
          return
        }
        const size = /^size (\d+) (\d+) ([01])$/.exec(line)
        if (size) {
          width = Number(size[1])
          height = Number(size[2])
          control = size[3] === '1'
          hello()
          return
        }
        if (!width || socket.writableNeedDrain) return
        const bytes = Buffer.from(line, 'base64')
        if (bytes.length + 17 > MAX_WIRE_BYTES || bytes[0] !== 255 || bytes[1] !== 216) return
        socket.write(encodeWire(2, encodeDeviceFrame(1, width, height, performance.now(), bytes)))
      })
    },
    async stop() {
      await stop?.()
      stop = undefined
    },
  }
}
