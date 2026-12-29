import { spawn } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { DebugFrame } from '@pitter/protocol'
import type { DebugAdapter } from './debug-adapter.js'
import { dap, type Body } from './debug-python-dap.js'

type Request = ReturnType<typeof dap>

async function locals(request: Request, frameId: number) {
  const { scopes } = await request('scopes', { frameId })
  const scope = scopes?.find((s) => s.presentationHint === 'locals' || s.name === 'Locals')
  if (!scope?.variablesReference) return {}
  const { variables = [] } = await request('variables', {
    variablesReference: scope.variablesReference,
    start: 0,
    count: 32,
  })
  return Object.fromEntries(
    variables
      .slice(0, 32)
      .filter((v) => !v.name.startsWith('__') && v.presentationHint?.kind !== 'virtual')
      .map((v) => [v.name.slice(0, 128), v.value.slice(0, 512)]),
  )
}

async function stack(request: Request, root: string, threadId: number) {
  const { stackFrames = [] } = await request('stackTrace', { threadId, startFrame: 0, levels: 16 })
  const base = await realpath(root)
  const frames: DebugFrame[] = []
  for (const frame of stackFrames.slice(0, 16)) {
    if (!frame.source?.path || !isAbsolute(frame.source.path) || !(frame.line > 0)) continue
    const path = await realpath(frame.source.path).catch(() => null)
    if (!path) continue
    const file = relative(base, path)
    if (!file || file === '..' || file.startsWith('..' + sep) || isAbsolute(file)) continue
    frames.push({
      file: file.split(sep).join('/'),
      line: frame.line,
      name: frame.name.slice(0, 160),
      locals: frames.length === 0 ? await locals(request, frame.id).catch(() => ({})) : {},
    })
  }
  return frames
}

export const startPython: DebugAdapter = (launch, events) => {
  const { root, program, args, breakpoint, env } = launch
  const python = process.platform === 'win32' ? 'python' : 'python3'
  const child = spawn(python, ['-I', '-m', 'debugpy.adapter'], { env, windowsHide: true, stdio: 'pipe' })
  let stopping = false
  let ready = false
  let thread: number | undefined
  let revision = 0
  let code: number | null = null
  let fallback: NodeJS.Timeout | undefined
  const request = dap(
    child,
    (name, body) => {
      void onEvent(name, body).catch(fail)
    },
    fail,
  )

  function stop() {
    if (stopping) return
    stopping = true
    revision++
    // debugpy owns its launcher and debuggee. Disconnect before closing stdio.
    void request('disconnect', { terminateDebuggee: true }).then(
      () => child.stdin.end(),
      () => child.stdin.end(),
    )
    fallback = setTimeout(() => child.kill('SIGTERM'), 6000)
    fallback.unref()
  }

  function fail() {
    if (stopping) return
    events.output('stderr', 'Python debugging failed. Check that Python and debugpy are installed and try again.\n')
    stop()
  }

  child.on('error', fail)
  child.once('close', () => {
    if (!stopping) fail()
    clearTimeout(fallback)
    events.ended(code)
  })

  async function configure() {
    if (breakpoint) {
      await request('setBreakpoints', {
        source: { path: resolve(root, breakpoint.file) },
        breakpoints: [{ line: breakpoint.line }],
      })
    }
    await request('configurationDone')
  }

  async function onEvent(name: string, body: Body) {
    if (stopping) return
    if (name === 'initialized') return configure()
    if (name === 'output' && (body.category === 'stdout' || body.category === 'stderr') && body.output) {
      events.output(body.category, body.output)
    }
    if (name === 'stopped' && body.threadId) {
      const current = ++revision
      thread = body.threadId
      const frames = await stack(request, root, thread)
      if (current === revision) events.paused(frames)
    }
    if (name === 'continued' && thread !== undefined) {
      thread = undefined
      revision++
      events.resumed()
    }
    if (name === 'exited') code = body.exitCode ?? null
    if (name === 'terminated') stop()
  }

  async function start() {
    await request('initialize', {
      adapterID: 'debugpy',
      clientID: 'pitter',
      linesStartAt1: true,
      columnsStartAt1: true,
      pathFormat: 'path',
    })
    if (stopping) return
    await request('launch', {
      type: 'debugpy',
      request: 'launch',
      name: 'Python',
      program: resolve(root, program),
      cwd: root,
      args,
      console: 'internalConsole',
      redirectOutput: true,
      subProcess: false,
      justMyCode: true,
    })
    ready = true
  }

  void start().catch(fail)
  return {
    stop,
    async control(action) {
      if (stopping || !ready) throw new Error('Debugger unavailable')
      if (action === 'pause') {
        const first = (await request('threads')).threads?.[0]
        if (!first || stopping || thread !== undefined) throw new Error('Cannot pause')
        await request('pause', { threadId: first.id })
        return
      }
      if (thread === undefined) throw new Error('Not paused')
      const commands = { continue: 'continue', next: 'next', in: 'stepIn', out: 'stepOut' } as const
      await request(commands[action], { threadId: thread })
    },
  }
}
