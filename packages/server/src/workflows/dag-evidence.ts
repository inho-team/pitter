import type { ChannelRef } from '@pitter/protocol'
import type { OrcaConnection } from '@pitter/orca-client'
import type { OrcaDeps } from '../orca/orca-deps.js'

// Keep only changed ranges, never whole unrelated worktree files in the shared snapshot.
function excerpt(before: string, after: string) {
  const a = before.split('\n'),
    b = after.split('\n')
  let start = 0,
    endA = a.length,
    endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const block = (lines: string[], end: number, prefix: string) => {
    const text = lines
      .slice(start, Math.min(start + 24, end))
      .map((line) => prefix + line)
      .join('\n')
    return text.slice(0, 900) + (text.length > 900 || end - start > 24 ? '\n…' : '')
  }
  return ['@@ ' + (start + 1) + ' @@', block(a, endA, '-'), block(b, endB, '+')].join('\n')
}

export function dagEvidence(git: OrcaDeps['git'], connect: (hostId: string) => OrcaConnection) {
  return async ({ hostId, worktreeId }: ChannelRef, answer: string) => {
    const files = answer.match(/^DAG_FILES: *(\[.*\]) *$/m)?.[1]
    if (!files) return ''
    try {
      const paths: unknown = JSON.parse(files)
      if (!Array.isArray(paths) || !paths.length) return ''
      const conn = connect(hostId)
      const { changes } = await git.status(conn, worktreeId)
      const selected = changes.filter((c) => paths.includes(c.path))
      const parts: string[] = []
      for (const c of selected.slice(0, 4)) {
        const diff = await git.diff(conn, worktreeId, c.path, c.area === 'staged')
        parts.push(
          c.path +
            ' (' +
            c.area +
            ')\n' +
            (diff.kind === 'text' ? excerpt(diff.original, diff.modified) : 'Binary or too large'),
        )
      }
      if (selected.length > 4 || paths.some((path) => !selected.some((c) => c.path === path)))
        parts.push('Some reported changes are unavailable.')
      return parts.join('\n').slice(0, 8000)
    } catch {
      return 'Git evidence unavailable.'
    }
  }
}
