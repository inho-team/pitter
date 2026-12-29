import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { target, readBytes } from './local-files-path.js'

export const maxFile = 4 * 1024 * 1024
export const tooLarge = Symbol('tooLarge')
export type Contents = Buffer | typeof tooLarge
export const utf8 = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
export const lines = (text: string) => text.replace(/\n$/, '').split('\n').filter(Boolean)
export const fields = (text: string) => text.split('\0').slice(0, -1)
export const failed = () => new Error('Could not finish the Git operation. Refresh the project and try again.')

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
    const { file, info } = target(this.cwd, path)
    if (!directory && info?.isDirectory()) throw failed()
    return file
  }

  async working(path: string): Promise<Contents> {
    const { info } = target(this.cwd, path)
    if (!info) return Buffer.alloc(0)
    if (!info.isFile()) throw failed()
    if (info.size > maxFile) return tooLarge
    const data = readBytes(this.cwd, { path, offset: 0, length: maxFile })
    if (!data || data.bytes.length !== info.size || data.size !== info.size) throw failed()
    return data.bytes
  }

  async blob(ref: string, path: string): Promise<Contents> {
    this.file(path, true)
    const object = ref + ':' + path
    const size = await this.optional('cat-file', '-s', object)
    if (!size) return Buffer.alloc(0)
    if (Number(size) > maxFile) return tooLarge
    return this.run(['cat-file', 'blob', object])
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
