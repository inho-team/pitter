import { execFile } from 'node:child_process'
import { constants, lstatSync, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { FilePath } from '@pitter/protocol'

export const maxFile = 4 * 1024 * 1024
export const tooLarge = Symbol('tooLarge')
export type Contents = Buffer | typeof tooLarge
export const utf8 = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
export const lines = (text: string) => text.replace(/\n$/, '').split('\n').filter(Boolean)
export const fields = (text: string) => text.split('\0').slice(0, -1)
export const failed = () => new Error('Could not finish the Git operation. Refresh the project and try again.')

export function fileName(path: string) {
  if (!FilePath.safeParse(path).success || /[\\:]/.test(path) || path.split('/').some((p) => /^\.git[ .]*$/i.test(p)))
    throw failed()
  return path
}

export function commitId(id: string) {
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(id)) throw failed()
  return id
}

export class Repository {
  private constructor(readonly cwd: string) {}

  static async at(cwd: string) {
    if (!isAbsolute(cwd) || realpathSync.native(cwd) !== cwd) throw failed()
    const git = new Repository(cwd)
    const top = (await git.text('rev-parse', '--show-toplevel')).replace(/\n$/, '')
    if (!top || realpathSync.native(top) !== cwd) throw failed()
    return git
  }

  file(path: string, directory = false) {
    let current = this.cwd
    const parts = fileName(path).split('/')
    for (const [index, part] of parts.entries()) {
      current = join(current, part)
      const info = lstatSync(current, { throwIfNoEntry: false })
      if (!info) continue
      const last = index === parts.length - 1
      if (info.isSymbolicLink() || !(last ? info.isFile() || (directory && info.isDirectory()) : info.isDirectory()))
        throw failed()
    }
    return current
  }

  async working(path: string): Promise<Contents> {
    const file = this.file(path)
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return
        throw failed()
      },
    )
    if (!handle) return Buffer.alloc(0)
    try {
      const info = await handle.stat()
      if (!info.isFile()) throw failed()
      if (info.size > maxFile) return tooLarge
      const buffer = Buffer.alloc(info.size + 1)
      const { bytesRead } = await handle.read(buffer)
      if (bytesRead !== info.size) throw failed()
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }

  async blob(ref: string, path: string): Promise<Contents> {
    const target = ref + ':' + fileName(path)
    const size = await this.optional('cat-file', '-s', target)
    if (!size) return Buffer.alloc(0)
    if (Number(size) > maxFile) return tooLarge
    return this.run(['cat-file', 'blob', target])
  }

  async head() {
    return (await this.optional('rev-parse', '--verify', '--quiet', 'HEAD'))?.trim() ?? null
  }

  async text(...args: string[]) {
    return utf8(await this.run(args))
  }
  async optional(...args: string[]) {
    const bytes = await this.run(args, { allowMissing: true })
    return bytes.length ? utf8(bytes) : undefined
  }

  run(args: string[], options: { allowMissing?: boolean; network?: boolean; input?: string } = {}): Promise<Buffer> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
    Object.assign(env, {
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
      GIT_SEQUENCE_EDITOR: 'true',
      GIT_ALLOW_PROTOCOL: options.network ? 'https:ssh' : '',
      LC_ALL: 'C',
    })
    const flags = [
      '--no-optional-locks',
      '--no-replace-objects',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'submodule.recurse=false',
      '-c',
      'color.ui=false',
    ]
    if (args[0] !== 'check-ignore') flags.push('--literal-pathspecs')
    return new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        [...flags, ...args],
        {
          env,
          cwd: this.cwd,
          encoding: 'buffer',
          timeout: options.network ? 90000 : 30000,
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
        },
        (error, stdout) => {
          if (!error) resolve(stdout)
          else if (options.allowMissing && (error.code === 1 || error.code === 128)) resolve(Buffer.alloc(0))
          else reject(failed())
        },
      )
      child.stdin?.on('error', () => reject(failed()))
      child.stdin?.end(options.input)
    })
  }
}
