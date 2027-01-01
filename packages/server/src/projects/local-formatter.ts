import type { EditorFormatter, FormatFileResult } from '@pitter/protocol'
import { execFile } from 'node:child_process'
import { lstatSync, realpathSync, statSync } from '../diagnostics/sync-fs.js'
import { devNull } from 'node:os'
import { delimiter, dirname, isAbsolute, join, matchesGlob, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { denied, target, textLimit, validPath } from './local-files-path.js'

function stamp(file: string) {
  const stat = lstatSync(file, { bigint: true })
  if (!stat.isFile() || file !== realpathSync.native(file)) denied()
  return [stat.dev, stat.ino, stat.ctimeNs, stat.size].join(':')
}

export function approveFormatter(root: string, settings: EditorFormatter) {
  const match =
    /^(prettier\s+--stdin-filepath\s+(["']?)\$\{(relativeFile|file)\}\2|gofmt|rustfmt\s+--emit\s+stdout)$/.exec(
      settings.command.trim(),
    )
  if (!match || settings.include.some((p) => !validPath(p) || /[!(){}]/.test(p))) denied()
  const name = settings.command.trim().split(/\s+/)[0]!
  const candidate = process.env.PATH?.split(delimiter)
    .filter((p) => isAbsolute(p))
    .map((p) => join(p, name))
    .find((p) => statSync(p, { throwIfNoEntry: false })?.isFile())
  if (!candidate) denied()
  const file = realpathSync.native(candidate)
  for (const value of [candidate, file]) {
    const diff = relative(root, value)
    if (!isAbsolute(diff) && !diff.startsWith('..' + sep)) denied()
  }
  return { settings, file, stamp: stamp(file), name, relative: match[3] === 'relativeFile' }
}
export type Formatter = ReturnType<typeof approveFormatter>
export function checkedFormatter(settings: EditorFormatter | undefined, approved: Formatter | null) {
  if (!settings?.command.trim()) return
  if (!approved || !isDeepStrictEqual(approved.settings, settings) || stamp(approved.file) !== approved.stamp) denied()
  return approved
}

export async function formatText(
  dir: string,
  { path, content }: { path: string; content: string },
  formatter?: Formatter,
): Promise<FormatFileResult> {
  const { file } = target(dir, path)
  const include = formatter?.settings.include
  if (!formatter || (include?.length && !include.some((pattern) => matchesGlob(path, pattern))))
    return { kind: 'skipped' }
  if (content.includes('\0') || Buffer.byteLength(content) > textLimit || stamp(formatter.file) !== formatter.stamp)
    denied()
  const args =
    formatter.name === 'prettier'
      ? [
          '--no-config',
          '--no-editorconfig',
          '--ignore-path',
          devNull,
          '--stdin-filepath',
          formatter.relative ? './' + path : file,
        ]
      : formatter.name === 'rustfmt'
        ? ['--emit', 'stdout']
        : []
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Check the formatter and try again.'))
    const child = execFile(
      formatter.file,
      args,
      {
        cwd: dir,
        env: { PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) },
        windowsHide: true,
        timeout: 10000,
        maxBuffer: textLimit,
        encoding: 'buffer',
      },
      (err, output) => {
        if (err || output.includes(0)) return fail()
        try {
          resolve({ kind: 'formatted', text: new TextDecoder('utf-8', { fatal: true }).decode(output) })
        } catch {
          fail()
        }
      },
    )
    child.stdin?.on('error', fail).end(content)
  })
}
