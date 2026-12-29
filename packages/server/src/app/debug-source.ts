import type { DebugReply, DebugRequest } from '@pitter/protocol'
import { localFiles } from '../projects/local-files.js'
import { redact } from '../terminals/debug-redact.js'
import type { Approvals } from '../shared/approvals.js'

export type Review = (
  plan: Pick<Parameters<Approvals['wait']>[0], 'target' | 'operation' | 'impact' | 'summary'>,
) => Promise<void>

export async function debugSource(
  input: Extract<DebugRequest, { op: 'source' | 'patch' }>,
  root: (project: string) => Promise<string>,
  review: Review,
  cli: boolean,
): Promise<DebugReply> {
  const { project, file } = input
  if (!/\.(?:[cm]?[jt]sx?|py)$/i.test(file) || /(?:^|\/)\.|(?:^|\/)node_modules\/|[\p{Cc}\p{Cf}]/u.test(file))
    throw Error()
  const files = localFiles(root)
  const current = await files.read(undefined, project, file)
  const { version, content } = current
  if (!version || current.binary || current.truncated) throw Error()
  const target = (await root(project)) + '/' + file
  if (input.op === 'source') {
    if (cli)
      await review({
        operation: 'session.read',
        target,
        summary: 'Share source lines with the local command',
        impact: 'Share up to 21 lines near line ' + input.line + '.',
      })
    const rows = content.split(/\r?\n/)
    if (input.line > rows.length) throw Error()
    const first = Math.max(1, input.line - 10)
    const lines = rows.slice(first - 1, input.line + 10).map((line) => redact(line.slice(0, 2000)))
    return { source: { file, first, lines, digest: version } }
  }
  const { digest, oldText, newText } = input
  const offset = content.indexOf(oldText)
  if (digest !== version || offset < 0 || content.indexOf(oldText, offset + 1) >= 0 || oldText === newText)
    throw Error()
  for (const text of [oldText, newText]) {
    if (/[\p{Cf}\p{Cc}]/u.test(text.replace(/[\t\n\r]/g, '')) || text.split('\n').some((line) => redact(line) !== line))
      throw Error()
  }
  const line = content.slice(0, offset).split('\n').length
  await review({
    operation: 'file.edit',
    target: target + ':' + line,
    summary: 'Apply the proposed change',
    impact:
      oldText
        .split('\n')
        .map((s) => '- ' + s)
        .join('\n') +
      '\n' +
      newText
        .split('\n')
        .map((s) => '+ ' + s)
        .join('\n'),
  })
  const result = await files.write(undefined, project, {
    path: file,
    version,
    content: content.slice(0, offset) + newText + content.slice(offset + oldText.length),
  })
  if (result.state !== 'saved') throw Error()
  return {}
}
