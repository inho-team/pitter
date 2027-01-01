import { nodeProgram } from './debug-adapter.js'
import { spawn } from 'node:child_process'
import { realpathSync } from '../diagnostics/sync-fs.js'
import type { Debugger, Runtime } from 'node:inspector'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WebSocket } from 'ws'
import type { DebugAction, DebugFrame } from '@pitter/protocol'
import type { DebugAdapter, DebugEvents, DebugLaunch } from './debug-adapter.js'

const commands: Record<DebugAction, string> = {
  continue: 'Debugger.resume',
  next: 'Debugger.stepOver',
  in: 'Debugger.stepInto',
  out: 'Debugger.stepOut',
  pause: 'Debugger.pause',
}

type Send = (method: string, params?: object) => Promise<unknown>

function projectFile(root: string, url: string) {
  if (!url.startsWith('file:///') || url.length > 16384) return
  try {
    const file = relative(root, fileURLToPath(url))
    if (!file || file.length > 4096 || isAbsolute(file) || file === '..' || file.startsWith('..' + sep)) return
    return file.split(sep).join('/')
  } catch {
    return
  }
}

function display(value: Runtime.RemoteObject) {
  if (value.subtype === 'null') return 'null'
  if (value.type === 'object' || value.type === 'function') return '[' + (value.className || value.type) + ']'
  return (value.unserializableValue ?? String(value.value)).slice(0, 256)
}

async function readLocals(send: Send, frame: Debugger.CallFrame) {
  const locals: Record<string, string> = Object.create(null)
  const scopes = frame.scopeChain.filter((scope) =>
    ['local', 'block', 'catch', 'script', 'module'].includes(scope.type),
  )
  for (const scope of scopes.slice(0, 4)) {
    const objectId = scope.object.objectId
    if (!objectId) continue
    const properties = (await send('Runtime.getProperties', {
      objectId,
      ownProperties: true,
    })) as Runtime.GetPropertiesReturnType
    for (const { name, value } of properties.result.slice(0, 64)) {
      if (value && name.length <= 128 && !Object.hasOwn(locals, name)) locals[name] = display(value)
      if (Object.keys(locals).length >= 32) return locals
    }
  }
  return locals
}

function debuggerSession({ root, breakpoint }: DebugLaunch, events: DebugEvents, send: Send) {
  const scripts = new Map<string, string>()
  let entry = true

  async function start() {
    await send('NodeRuntime.notifyWhenWaitingForDisconnect', { enabled: true })
    await send('Debugger.enable')
    await send('Debugger.setBlackboxPatterns', { patterns: ['^node:'] })
    if (breakpoint) {
      await send('Debugger.setBreakpointByUrl', {
        url: pathToFileURL(resolve(root, breakpoint.file)).href,
        lineNumber: breakpoint.line - 1,
      })
    }
    await send('Runtime.runIfWaitingForDebugger')
  }

  function parsed({ scriptId, url }: Debugger.ScriptParsedEventDataType) {
    const file = projectFile(root, url)
    if (!file) return
    if (scripts.size >= 4096) scripts.delete(scripts.keys().next().value!)
    scripts.set(scriptId, file)
  }

  async function paused({ callFrames, hitBreakpoints }: Debugger.PausedEventDataType) {
    const frames: DebugFrame[] = []
    let current
    for (const frame of callFrames.slice(0, 64)) {
      const file = scripts.get(frame.location.scriptId)
      if (!file) continue
      current ??= frame
      frames.push({
        file,
        line: frame.location.lineNumber + 1,
        name: frame.functionName.slice(0, 128) || '<main>',
        locals: {},
      })
      if (frames.length === 16) break
    }
    const top = frames[0]
    const skip =
      entry && !hitBreakpoints?.length && (!breakpoint || top?.file !== breakpoint.file || top.line !== breakpoint.line)
    entry = false
    if (skip || !top || !current) {
      await send('Debugger.resume')
      return
    }
    if (current !== callFrames[0]) {
      await send('Debugger.stepOut')
      return
    }
    top.locals = await readLocals(send, current)
    events.paused(frames)
  }

  return { start, parsed, paused }
}

function inspector(socket: WebSocket, launch: DebugLaunch, events: DebugEvents, stop: () => void) {
  let sequence = 0
  const pending = new Map<number, (result: unknown, failed?: boolean) => void>()
  const send: Send = (method, params) =>
    new Promise((accept, reject) => {
      if (socket.readyState !== WebSocket.OPEN || pending.size >= 16) return reject(new Error('Debugger unavailable'))
      const id = ++sequence
      const timeout = setTimeout(stop, 10000)
      pending.set(id, (result, failed) => {
        clearTimeout(timeout)
        pending.delete(id)
        if (failed) reject(new Error('Debugger command failed'))
        else accept(result)
      })
      socket.send(JSON.stringify({ id, method, params }))
    })
  const session = debuggerSession(launch, events, send)
  let finished = false
  socket.once('open', () => void session.start().catch(stop))
  socket.on('message', (data) => {
    try {
      const { id, method, params, result, error } = JSON.parse(data.toString())
      if (id) pending.get(id)?.(result, !!error)
      else if (method === 'Debugger.scriptParsed') session.parsed(params)
      else if (method === 'Debugger.paused') void session.paused(params).catch(stop)
      else if (method === 'Debugger.resumed') events.resumed()
      else if (method === 'NodeRuntime.waitingForDisconnect') {
        finished = true
        socket.close()
      }
    } catch {
      stop()
    }
  })
  socket.once('error', stop)
  socket.once('close', () => {
    for (const reject of pending.values()) reject(undefined, true)
    if (!finished) stop()
  })
  return send
}

export const startNode: DebugAdapter = (launch, events) => {
  const { program, args, env } = launch
  const root = realpathSync.native(launch.root)
  const child = spawn(
    nodeProgram(),
    ['--inspect-brk=127.0.0.1:0', '--inspect-publish-uid=stderr', '--', resolve(root, program), ...args],
    {
      cwd: root,
      env: { ...env, NODE_OPTIONS: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  )
  let socket: WebSocket | undefined
  let send: Send | undefined
  let stopped = false
  let first = ''
  const deadline = setTimeout(stop, 10000)
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(deadline)
    socket?.terminate()
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }
  child.once('error', stop)
  child.once('exit', stop)
  child.once('close', (code) => {
    stop()
    events.ended(code)
  })
  child.stdout.setEncoding('utf8').on('data', (text) => events.output('stdout', text))
  child.stderr.setEncoding('utf8').on('data', (text: string) => {
    if (socket) return events.output('stderr', text)
    if (stopped) return
    // Only the launch banner is trusted. Project code cannot run until we release the entry pause.
    first += text
    const end = first.indexOf('\n')
    if (end < 0 && first.length <= 256) return
    const url = /^Debugger listening on (ws:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9-]{36})\r?$/.exec(first.slice(0, end))?.[1]
    if (!url || end < 0 || end > 256) return stop()
    socket = new WebSocket(url, { maxPayload: 2 * 1024 * 1024, perMessageDeflate: false, handshakeTimeout: 5000 })
    socket.once('open', () => clearTimeout(deadline))
    send = inspector(socket, { ...launch, root }, events, stop)
    if (first.length > end + 1) events.output('stderr', first.slice(end + 1))
    first = ''
  })
  return {
    stop,
    async control(action) {
      if (!send || stopped) throw new Error('Debugger unavailable')
      await send(commands[action])
    },
  }
}
