import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from '../diagnostics/sync-fs.js'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import * as z from 'zod'
import type { VideoJobCreate } from '@pitter/protocol'
import { digest } from './production.js'
import { videoPath } from './video-tools.js'

export type Clip = Extract<VideoJobCreate, { kind: 'clip' }>
type Request =
  | Pick<Clip, 'kind' | 'visual' | 'motion' | 'character' | 'seed'>
  | { kind: 'speech'; speaker: string; seed: number; text: string; style: string }
export type GpuDesktop = {
  host: string
  name: string
  run: (spec: Request, out: string, signal: AbortSignal) => Promise<void>
}
const device = z.strictObject({
  host: z.uuid(),
  name: z.string().trim().min(1).max(100),
  worktreeId: z.string().min(1).max(1024),
})
const receipt = z.object({ out: z.string(), sha256: z.string().length(64) })
const execute = promisify(execFile)

// Only the local app configuration chooses the terminal target. Never accept a
// terminal command, a worktree, or the location of the CLI from a browser.
export function gpuDesktop(
  dataDir: string,
  bundle: string | undefined,
  engine: string | undefined,
  log: (s: string) => void,
  node = process.execPath,
): GpuDesktop | undefined {
  const file = join(dataDir, 'video', 'worker.json')
  if (!bundle || !existsSync(file)) return
  const cli = join(bundle, 'pitter.mjs')
  try {
    const info = lstatSync(file)
    if (!info.isFile() || info.size > 8192 || !existsSync(cli)) throw new Error()
    const { host, name, worktreeId } = device.parse(JSON.parse(readFileSync(file, 'utf8')))
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: videoPath(engine).join(delimiter),
      PITTER_USER_DATA: dataDir,
    }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.PITTER_CONNECTION
    delete env.KRILL_CONNECTION
    delete env.PITTER_VIDEO_STOP
    return {
      host,
      name,
      async run(spec, out, signal) {
        signal.throwIfAborted()
        const dir = mkdtempSync(join(tmpdir(), 'pitter-video-'))
        const path = join(dir, 'request.json')
        const stop = join(dir, 'stop')
        const argv = [cli, 'video', 'remote', path, '--host', host, '--worktree', worktreeId, '--json']
        let stopping: Promise<void> | undefined
        const cancel = () => {
          try {
            writeFileSync(stop, '', { mode: 0o600 })
          } catch {
            log('Cannot stop the GPU transfer.')
          }
          if (spec.kind === 'clip')
            stopping = execute(node, [...argv, '--cancel'], { env, windowsHide: true, timeout: 120000 })
              .then(({ stdout }) => {
                log(
                  'GPU cancellation: ' + z.enum(['cancelled', 'completed', 'missing']).parse(JSON.parse(stdout).status),
                )
              })
              .catch(() => log('Could not confirm GPU cancellation. Check the desktop before retrying.'))
        }
        try {
          writeFileSync(path, JSON.stringify(spec), { flag: 'wx', mode: 0o600 })
          signal.addEventListener('abort', cancel, { once: true })
          const { stdout } = await execute(node, [...argv, '--out', out], {
            env: { ...env, PITTER_VIDEO_STOP: stop },
            windowsHide: true,
            maxBuffer: 65536,
          })
          signal.throwIfAborted()
          const result = receipt.parse(JSON.parse(stdout))
          if (result.out !== out || digest(readFileSync(out)) !== result.sha256)
            throw new Error('GPU output checksum mismatch.')
        } catch (e) {
          const message = e instanceof Error && 'stderr' in e && typeof e.stderr === 'string' ? e.stderr.trim() : ''
          throw new Error(message.slice(0, 500) || 'The desktop did not return a verified result.')
        } finally {
          signal.removeEventListener('abort', cancel)
          await stopping
          rmSync(dir, { recursive: true, force: true })
        }
      },
    }
  } catch {
    log('Invalid video/worker.json or missing bundled CLI. GPU generation is disabled.')
    return
  }
}
