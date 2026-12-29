import type { GitBlame, GitRef, GitHistory, GitBranch, GitDiff, DiffEncodingOptions } from '@pitter/protocol'
import { Repository, tooLarge, fields, lines, failed, type Contents } from './local-git-command.js'

function label(ref: string): GitRef | undefined {
  if (ref.startsWith('refs/heads/')) return { kind: 'local', name: ref.slice(11) }
  if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) return { kind: 'remote', name: ref.slice(13) }
  if (ref.startsWith('refs/tags/')) return { kind: 'tag', name: ref.slice(10) }
}

async function refs(git: Repository) {
  const rows = lines(
    await git.text(
      'for-each-ref',
      '--format=%(HEAD)%00%(refname)%00%(objectname)%00%(*objectname)',
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ),
  )
  return rows.flatMap((row) => {
    const [star, name, id, target] = row.split('\0')
    const ref = label(name!)
    return ref ? [{ ref, current: star === '*', id: target || id! }] : []
  })
}

export async function branches(git: Repository): Promise<GitBranch[]> {
  return (await refs(git)).flatMap(({ ref, current }) =>
    ref.kind === 'local' || ref.kind === 'remote' ? [{ name: ref.name, kind: ref.kind, current }] : [],
  )
}

export async function history(git: Repository, opts: { limit: number; all: boolean }): Promise<GitHistory> {
  const limit = Number.isFinite(opts.limit) ? Math.max(1, Math.min(200, Math.floor(opts.limit))) : 50
  const head = await git.head()
  if (!head && !opts.all) return { commits: [], hasMore: false }
  const [raw, labels] = await Promise.all([
    git.text(
      'log',
      '--no-show-signature',
      '--topo-order',
      '-z',
      '--format=%H%x00%h%x00%P%x00%ct%x00%s%x00%B',
      '-n',
      String(limit + 1),
      opts.all ? '--all' : head!,
      '--',
    ),
    refs(git),
  ])
  const rows = fields(raw)
  const commits: GitHistory['commits'] = []
  for (let i = 0; i < rows.length && commits.length < limit; i += 6) {
    const id = rows[i]!
    const refs = labels
      .filter((x) => x.id === id)
      .map(({ ref, current }): GitRef => (current ? { ...ref, kind: 'head' } : ref))
    if (head === id && !refs.some((ref) => ref.kind === 'head')) refs.unshift({ kind: 'head', name: 'HEAD' })
    commits.push({
      id,
      shortId: rows[i + 1]!,
      parents: rows[i + 2]!.split(' ').filter(Boolean),
      time: Number(rows[i + 3]) * 1000,
      subject: rows[i + 4]!,
      message: rows[i + 5]!.trimEnd(),
      refs,
    })
  }
  return { commits, hasMore: rows.length > limit * 6 }
}

const aliases: Record<string, string> = {
  utf16le: 'utf-16le',
  utf16be: 'utf-16be',
  cp950: 'big5',
  big5hkscs: 'big5',
  shiftjis: 'shift_jis',
  eucjp: 'euc-jp',
  euckr: 'euc-kr',
  macroman: 'macintosh',
  koi8r: 'koi8-r',
  koi8u: 'koi8-u',
}
function decode(bytes: Buffer, options?: DiffEncodingOptions) {
  const encoding = options?.fileEncoding ?? 'utf8'
  let label = aliases[encoding] ?? encoding.replace(/^windows/, 'windows-').replace(/^iso8859/, 'iso-8859-')
  if (options?.guessFileEncoding !== false && bytes.length >= 2) {
    if (bytes.readUInt16BE() === 0xfffe) label = 'utf-16le'
    if (bytes.readUInt16BE() === 0xfeff) label = 'utf-16be'
  }
  const text = new TextDecoder(label, { fatal: true }).decode(bytes)
  if (text.includes('\0')) throw failed()
  return text
}

export function diff(original: Contents, modified: Contents, encoding?: DiffEncodingOptions): GitDiff {
  if (original === tooLarge || modified === tooLarge) return { kind: 'binary', tooLarge: true }
  try {
    return { kind: 'text', original: decode(original, encoding), modified: decode(modified, encoding) }
  } catch {
    return { kind: 'binary', tooLarge: false }
  }
}

export async function workingDiff(git: Repository, path: string, staged: boolean, encoding?: DiffEncodingOptions) {
  git.file(path)
  if (!staged) return diff(await git.blob('', path), await git.working(path), encoding)
  const rows = fields(
    await git.text('diff', '--cached', '--no-ext-diff', '--no-textconv', '--name-status', '-M', '-z', '--'),
  )
  let from = path
  for (let i = 0; i < rows.length;) {
    const rename = rows[i++]!.startsWith('R')
    const old = rows[i++]!
    if (rename && rows[i++] === path) from = old
  }
  return diff(await git.blob('HEAD', from), await git.blob('', path), encoding)
}

export async function blame(git: Repository, path: string, known?: string): Promise<GitBlame> {
  git.file(path)
  const head = await git.head()
  if (!head || !(await git.optional('cat-file', '-t', head + ':' + path))) return { kind: 'untracked' }
  const headOid = head + ((await git.text('rev-parse', '--is-shallow-repository')).trim() === 'true' ? '+shallow' : '')
  if (known === headOid) return { kind: 'unchanged' }
  const bytes = await git.blob(head, path)
  if (bytes === tooLarge) return { kind: 'too-large' }
  try {
    const headText = decode(bytes)
    const rows = lines(await git.text('blame', '--no-textconv', '--line-porcelain', head, '--', path))
    const commits: Extract<GitBlame, { kind: 'ready' }>['commits'] = []
    const positions = new Map<string, number>()
    const ranges: number[] = []
    for (let i = 0; i < rows.length;) {
      const [oid, , line] = rows[i++]!.split(' ')
      const props = new Map<string, string>()
      while (i < rows.length && !rows[i]!.startsWith('\t')) {
        const row = rows[i++]!,
          space = row.indexOf(' ')
        props.set(row.slice(0, space), row.slice(space + 1))
      }
      i++
      if (!positions.has(oid!)) {
        positions.set(oid!, commits.length)
        commits.push({
          oid: oid!,
          author: props.get('author')!,
          authorEmail: props.get('author-mail')!.slice(1, -1),
          authorTime: Number(props.get('author-time')) * 1000,
          summary: props.get('summary') ?? '',
        })
      }
      const index = positions.get(oid!)!
      if (ranges.at(-1) === index) ranges[ranges.length - 2] = ranges.at(-2)! + 1
      else ranges.push(Number(line), 1, index)
    }
    return { kind: 'ready', headOid, headText, commits, ranges }
  } catch {
    return { kind: 'unavailable' }
  }
}
