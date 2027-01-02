import { CheckpointResult, GitActionResult, WriteFileResult, type GitIgnored } from '@pitter/protocol'
import { uiText } from '../../i18n/server-text.js'
import { checked } from '../response.js'
import type { PitterClient } from './types.js'
import { type Transport } from './transport.js'

export function files(
  ctx: Transport,
): Pick<
  PitterClient,
  | 'git'
  | 'review'
  | 'files'
  | 'linkPreview'
  | 'visual'
  | 'terminalImage'
  | 'chatImage'
  | 'terminalFile'
  | 'terminalRunning'
  | 'renameTerminal'
  | 'holdFile'
  | 'speech'
> {
  return {
    git: {
      status: (h, worktree) => ctx.call(`${ctx.host(h)}/git/status?${ctx.q({ worktree })}`),
      history: (h, worktree, o) =>
        ctx.call(`${ctx.host(h)}/git/history?${ctx.q({ worktree, limit: String(o.limit), all: o.all ? '1' : '0' })}`),
      branches: (h, worktree) => ctx.call(`${ctx.host(h)}/git/branches?${ctx.q({ worktree })}`),
      commitDraft: (h, worktree) =>
        ctx.call(`${ctx.host(h)}/git/commit-draft`, {
          method: 'POST',
          body: JSON.stringify({ worktree, confirmed: true }),
        }),
      blame: (h, worktree, path, knownHeadOid, signal) =>
        ctx.call(
          `${ctx.host(h)}/git/blame?${ctx.q({ worktree, path, ...(knownHeadOid ? { knownHeadOid } : {}) })}`,
          signal ? { signal } : {},
        ),
      diff: (h, worktree, path, staged, encoding) =>
        ctx.call(
          `${ctx.host(h)}/git/diff?${ctx.q({ worktree, path, staged: staged ? '1' : '0', ...ctx.encodingQuery(encoding) })}`,
        ),
      compare: (h, worktree, base, upstream) =>
        ctx.call(
          `${ctx.host(h)}/git/compare?${ctx.q({ worktree, ...(base ? { base } : upstream ? { upstream } : {}) })}`,
        ),
      compareDiff: (h, worktree, a, encoding) =>
        ctx.call(
          `${ctx.host(h)}/git/compare/diff?${ctx.q({
            worktree,
            path: a.path,
            ...ctx.encodingQuery(encoding),
            mergeBase: a.mergeBase,
            head: a.head,
            ...(a.oldPath ? { oldPath: a.oldPath } : {}),
          })}`,
        ),
      ignored: async (h, worktree, paths) => {
        const found: string[] = []
        // Asks in batches of the number the server accepts at once.
        for (let i = 0; i < paths.length; i += 5000)
          found.push(
            ...(
              await ctx.call<GitIgnored>(`${ctx.host(h)}/git/ignored`, {
                method: 'POST',
                body: JSON.stringify({ worktree, paths: paths.slice(i, i + 5000) }),
              })
            ).paths,
          )
        return found
      },
      checkpoints: async (h, a) =>
        checked(
          CheckpointResult,
          await ctx.call(`${ctx.host(h)}/git/checkpoints`, { method: 'POST', body: JSON.stringify(a) }),
        ),
      discardable: (h, worktree) => ctx.call(`${ctx.host(h)}/git/discard?${ctx.q({ worktree })}`),
      discard: (h, a) => ctx.call(`${ctx.host(h)}/git/discard`, { method: 'POST', body: JSON.stringify(a) }),
      resolve: (h, a) => ctx.call(`${ctx.host(h)}/git/resolve`, { method: 'POST', body: JSON.stringify(a) }),
      act: async (h, worktree, action) =>
        checked(
          GitActionResult,
          await ctx.call(`${ctx.host(h)}/git/action`, { method: 'POST', body: JSON.stringify({ worktree, action }) }),
          uiText('conflict.unknown'),
        ),
    },
    review: {
      status: (h, worktree, fresh) =>
        ctx.call(`${ctx.host(h)}/review?${ctx.q({ worktree, fresh: fresh ? '1' : '0' })}`),
      draft: (h, worktree, base) => ctx.call(`${ctx.host(h)}/review/draft?${ctx.q({ worktree, base })}`),
      create: (h, a) => ctx.call(`${ctx.host(h)}/review`, { method: 'POST', body: JSON.stringify(a) }),
      checks: (h, a, fresh) =>
        ctx.call(`${ctx.host(h)}/review/checks?${ctx.q({ fresh: fresh ? '1' : '0' })}`, {
          method: 'POST',
          body: JSON.stringify(a),
        }),
      check: (h, a) => ctx.call(`${ctx.host(h)}/review/check`, { method: 'POST', body: JSON.stringify(a) }),
      rerun: (h, a) => ctx.call(`${ctx.host(h)}/review/rerun`, { method: 'POST', body: JSON.stringify(a) }),
    },
    files: {
      preview: async (h, worktree, path) => {
        const grant = await ctx.call<import('@pitter/protocol').FileGrant>(ctx.host(h) + '/files/preview', {
          method: 'POST',
          body: JSON.stringify({ worktree, path }),
        })
        return { ...grant, url: ctx.base + '/file-preview/' + encodeURIComponent(grant.token) }
      },
      lease: (h, token, close) =>
        ctx.call(ctx.host(h) + '/files/preview/lease', {
          method: 'POST',
          body: JSON.stringify({ token, close }),
          keepalive: close,
        }),
      list: (h, worktree, path) => ctx.call(`${ctx.host(h)}/files/list?${ctx.q({ worktree, path })}`),
      read: (h, worktree, path) => ctx.call(`${ctx.host(h)}/files/read?${ctx.q({ worktree, path })}`),
      format: (h, a) => ctx.call(`${ctx.host(h)}/files/format`, { method: 'POST', body: JSON.stringify(a) }),
      write: async (h, a) =>
        checked(
          WriteFileResult,
          await ctx.call(`${ctx.host(h)}/files/write`, { method: 'POST', body: JSON.stringify(a) }),
        ),
      create: (h, a) => ctx.call(`${ctx.host(h)}/files/create`, { method: 'POST', body: JSON.stringify(a) }),
      createFolder: (h, a) => ctx.call(`${ctx.host(h)}/files/createDir`, { method: 'POST', body: JSON.stringify(a) }),
      rename: (h, a) => ctx.call(`${ctx.host(h)}/files/rename`, { method: 'POST', body: JSON.stringify(a) }),
      remove: (h, a) => ctx.call(`${ctx.host(h)}/files/delete`, { method: 'POST', body: JSON.stringify(a) }),
      find: (h, worktree, query, signal) =>
        ctx.call(`${ctx.host(h)}/files/find?${ctx.q({ worktree, query })}`, { signal }),
      search: (h, a, signal) =>
        ctx.call(`${ctx.host(h)}/files/search`, { method: 'POST', body: JSON.stringify(a), signal }),
    },
    linkPreview: (h, url, signal) =>
      ctx.call(`${ctx.host(h)}/link-preview`, { method: 'POST', body: JSON.stringify({ url }), signal }),
    visual: (h, session, file, lang, signal) =>
      ctx.call(`${ctx.host(h)}/visual?${ctx.q({ session, file, lang })}`, signal ? { signal } : {}),
    terminalImage: (h, key, index, signal) =>
      ctx.call(`${ctx.host(h)}/terminal-image?${ctx.q({ key, index: String(index) })}`, signal ? { signal } : {}),
    chatImage: (h, session, item, index, signal) =>
      ctx.call(`${ctx.host(h)}/chat-image?${ctx.q({ session, item, index: String(index) })}`, signal ? { signal } : {}),
    terminalFile: (h, worktree, file) =>
      ctx.call(`${ctx.host(h)}/terminal-files?${ctx.q({ name: file.name, ...(worktree ? { worktree } : {}) })}`, {
        method: 'POST',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    terminalRunning: (h, id) =>
      ctx.call(`${ctx.host(h)}/terminal-running?${ctx.q({ id })}`, { signal: AbortSignal.timeout(5000) }),
    renameTerminal: async (h, terminalId, title) => {
      await ctx.call(`${ctx.host(h)}/terminal-title`, {
        method: 'POST',
        body: JSON.stringify({ terminalId, title }),
        headers: { 'content-type': 'application/json' },
      })
    },
    holdFile: (file) =>
      ctx.call(`/api/v1/files?${ctx.q({ name: file.name })}`, {
        method: 'POST',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    speech: {
      manage: (h, edit, lang) =>
        ctx.call(`${ctx.host(h)}/speech/settings?${ctx.q({ lang })}`, { method: 'PATCH', body: JSON.stringify(edit) }),
      setup: (h, lang) => ctx.call(`${ctx.host(h)}/speech?${ctx.q({ lang })}`),
      use: (h, modelId, lang) =>
        ctx.call(`${ctx.host(h)}/speech/use?${ctx.q({ lang })}`, { method: 'POST', body: JSON.stringify({ modelId }) }),
      download: async (h, modelId) => {
        await ctx.call(`${ctx.host(h)}/speech/download`, { method: 'POST', body: JSON.stringify({ modelId }) })
      },
      start: async (h, a) => {
        await ctx.call(`${ctx.host(h)}/speech/start`, { method: 'POST', body: JSON.stringify(a) })
      },
      chunk: (h, a) => ctx.call(`${ctx.host(h)}/speech/chunk`, { method: 'POST', body: JSON.stringify(a) }),
      finish: (h, id) => ctx.call(`${ctx.host(h)}/speech/finish`, { method: 'POST', body: JSON.stringify({ id }) }),
      cancel: async (h, id) => {
        await ctx.call(`${ctx.host(h)}/speech/cancel`, { method: 'POST', body: JSON.stringify({ id }) })
      },
    },
  }
}
