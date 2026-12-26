import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { writeFileSync, unlinkSync, mkdtempSync } from 'node:fs'
import { directory } from './paths.js'

export async function locked<T>(path: string, run: (dir: string) => Promise<T>) {
  const lock = join(path, '.pitter-unity.lock')
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
  try {
    return await run(mkdtempSync(join(directory(path, 'PitterArtifacts'), 'run-')))
  } finally {
    unlinkSync(lock)
  }
}

export function execute(editor: string, path: string, args: string[], timeout: number) {
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) throw new Error('Invalid Unity timeout.')
  const start = Date.now()
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'PATH',
    'SystemRoot',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
  ])
    env[key] = process.env[key]
  return new Promise<{ code: number; log: string; durationMs: number }>((resolve, reject) => {
    const child = spawn(editor, ['-batchmode', '-projectPath', path, ...args], {
      cwd: path,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    })
    let log = '',
      expired = false
    const append = (text: string) => {
      log = (log + text).slice(-2097152)
    }
    child.stdout.setEncoding('utf8').on('data', append)
    child.stderr.setEncoding('utf8').on('data', append)
    let force: NodeJS.Timeout | undefined
    const timer = setTimeout(() => {
      expired = true
      child.kill('SIGTERM')
      force = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, 2000)
    }, timeout)
    child.on('error', () => reject(new Error('Cannot run Unity.')))
    child.once('close', (code) => {
      clearTimeout(timer)
      clearTimeout(force)
      if (expired || code === null) reject(new Error(expired ? 'Unity timed out.' : 'Unity stopped.'))
      else resolve({ code, log, durationMs: Date.now() - start })
    })
  })
}
