import { databaseClient } from '../database.js'
import { reportClient, manualWorkflow, memoryCommand } from '@pitter/protocol'
import { deviceFetch } from './proof.js'
import { MAIL_MS } from '../request-timeout.js'
import { ApiFailure } from '../api-failure.js'
import type { VideoJob, VideoLink, VideoStatus } from '@pitter/protocol'
import type { ApiError } from '@pitter/protocol'
import { driveClient } from '../drive.js'
import { createConnectionsClient } from '../connections.js'
import { createRemoteFilesClient } from '../remote-files.js'
import { createMailClient } from '../mail.js'
import { createKnowledgeClient } from '../knowledge.js'
import type { PitterClient } from './types.js'
import { type Transport } from './transport.js'

export function services(
  ctx: Transport,
): Pick<
  PitterClient,
  | 'reports'
  | 'pastSessions'
  | 'push'
  | 'usage'
  | 'botTools'
  | 'channels'
  | 'teams'
  | 'trends'
  | 'paperTrades'
  | 'calendar'
  | 'schedule'
  | 'notes'
  | 'sendToAgent'
  | 'tickets'
  | 'workflows'
  | 'scenes'
  | 'video'
  | 'knowledge'
  | 'database'
  | 'drive'
  | 'connections'
  | 'remoteFiles'
  | 'mail'
> {
  let kit: Promise<string> | undefined
  return {
    reports: reportClient((path, method, body) =>
      ctx.admin(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }),
    ),
    pastSessions: (request) => ctx.admin('/api/v1/past-sessions', { method: 'POST', body: JSON.stringify(request) }),
    push: {
      status: () => ctx.call('/api/v1/push'),
      subscribe: (input) => ctx.call('/api/v1/push/subscribe', { method: 'POST', body: JSON.stringify(input) }),
      unsubscribe: () => ctx.call('/api/v1/push/subscribe', { method: 'DELETE' }),
      test: async () => {
        await ctx.call('/api/v1/push/test', { method: 'POST' })
      },
    },
    usage: (h, refresh, overview) =>
      ctx.call(`${ctx.host(h)}/usage${refresh ? '?refresh=1' : overview ? '?overview=1' : ''}`),
    botTools: {
      list: (revision) => ctx.call('/api/v1/bot-tools?revision=' + revision),
      files: (id, n) => ctx.call(`/api/v1/bot-tools/${encodeURIComponent(id)}/versions/${n}/files`),
      // On a phone, changes only after the admin lock is released.
      act: (action) => ctx.admin('/api/v1/bot-tools', { method: 'POST', body: JSON.stringify(action) }),
    },
    channels: {
      draft: (id, input, request) =>
        ctx.call('/api/v1/channels/draft', { method: 'POST', body: JSON.stringify({ id, input, request }) }),
      skills: () => ctx.call('/api/v1/channels/skills'),
      search: (query) => ctx.call('/api/v1/channels/search', { method: 'POST', body: JSON.stringify({ query }) }),
      earlier: (roomId, before) => ctx.call('/api/v1/channels/messages?' + new URLSearchParams({ roomId, before })),
      list: (revision) => ctx.call('/api/v1/channels?recent=1&revision=' + revision),
      act: (action) =>
        (manualWorkflow(action) ||
          (action.kind === 'post' && action.roomId.startsWith('dm:') && memoryCommand(action.text))
          ? ctx.admin
          : ctx.call)('/api/v1/channels?recent=1', { method: 'POST', body: JSON.stringify(action) }),
    },
    teams: {
      profiles: {
        list: () => ctx.call('/api/v1/profiles'),
        save: (id, adapter) => ctx.call('/api/v1/profiles', { method: 'PATCH', body: JSON.stringify({ id, adapter }) }),
      },
      list: () => ctx.call('/api/v1/teams'),
      createTeam: (input) => ctx.call('/api/v1/teams', { method: 'POST', body: JSON.stringify(input) }),
      patchTeam: (id, p) =>
        ctx.call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteTeam: (id) => ctx.call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      createMember: (input) => ctx.call('/api/v1/members', { method: 'POST', body: JSON.stringify(input) }),
      patchMember: (id, p) =>
        ctx.call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteMember: (id) => ctx.call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      patchAssistant: (p) => ctx.call('/api/v1/assistant', { method: 'PATCH', body: JSON.stringify(p) }),
      personal: (change) =>
        ctx.admin('/api/v1/assistant/personal', change ? { method: 'POST', body: JSON.stringify(change) } : {}),
      renewAssistant: (summary) =>
        (summary ? ctx.admin : ctx.call)('/api/v1/assistant/new', {
          method: 'POST',
          body: JSON.stringify({ summary }),
        }),
    },
    paperTrades: {
      list: () => ctx.call('/api/v1/paper-trades'),
      add: (order) => ctx.call('/api/v1/paper-trades', { method: 'POST', body: JSON.stringify(order) }),
    },
    trends: {
      state: (change) => ctx.admin('/api/v1/trends', change ? { method: 'POST', body: JSON.stringify(change) } : {}),
      items: (purpose) => ctx.admin('/api/v1/trends/items?purpose=' + purpose),
    },
    calendar: {
      status: () => ctx.call('/api/v1/calendar/status'),
      connect: () => ctx.call('/api/v1/calendar/connect', { method: 'POST', body: '{}' }),
      disconnect: () => ctx.call('/api/v1/calendar/disconnect', { method: 'POST', body: '{}' }),
      list: (month) => ctx.call('/api/v1/calendar/events?month=' + encodeURIComponent(month)),
      write: (change) => ctx.call('/api/v1/calendar/events', { method: 'POST', body: JSON.stringify(change) }),
    },
    schedule: {
      list: () => ctx.call('/api/v1/schedule'),
      save: (change) => ctx.call('/api/v1/schedule', { method: 'POST', body: JSON.stringify(change) }),
    },
    notes: {
      create: (input) => ctx.call('/api/v1/notes', { method: 'POST', body: JSON.stringify(input) }),
      edit: (id, text) =>
        ctx.call(`/api/v1/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
      delete: (id) => ctx.call(`/api/v1/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    sendToAgent: (h, a) => ctx.call(`${ctx.host(h)}/agent-message`, { method: 'POST', body: JSON.stringify(a) }),
    tickets: {
      start: (id, delegate) =>
        ctx.call(`/api/v1/tickets/${encodeURIComponent(id)}/start${delegate ? '?delegate=1' : ''}`, { method: 'POST' }),
      delegation: (hostId, sessionId, setting, quiet = false) =>
        ctx.admin(
          '/api/v1/task-board/delegation?' + ctx.q({ hostId, sessionId }),
          setting === undefined ? {} : { method: 'PATCH', body: JSON.stringify({ setting }) },
          { quiet },
        ),
      board: async (action, quiet = false) => {
        if (action) await ctx.admin('/api/v1/task-board', { method: 'POST', body: JSON.stringify(action) })
        return ctx.admin('/api/v1/task-board', {}, { quiet })
      },
      events: (id, after) => ctx.call(`/api/v1/tickets/${encodeURIComponent(id)}/events?after=${after}`),
      list: () => ctx.call('/api/v1/tickets'),
      create: (input) => ctx.call('/api/v1/tickets', { method: 'POST', body: JSON.stringify(input) }),
      patch: (id, p) =>
        ctx.call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      comment: (id, body) =>
        ctx.call(`/api/v1/tickets/${encodeURIComponent(id)}/comments`, {
          method: 'POST',
          body: JSON.stringify({ body }),
        }),
      delete: (id) => ctx.call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    workflows: {
      dag: {
        plan: (id, brief) =>
          ctx.admin(`/api/v1/workflows/${encodeURIComponent(id)}/dag`, {
            method: 'POST',
            body: JSON.stringify({ brief }),
          }),
        act: (id, action) =>
          ctx.admin(`/api/v1/runs/${encodeURIComponent(id)}/dag`, { method: 'POST', body: JSON.stringify(action) }),
      },
      list: () => ctx.call('/api/v1/workflows'),
      remove: (id) => ctx.call('/api/v1/workflows/' + encodeURIComponent(id), { method: 'DELETE' }),
      ensure: (scope, ownerId, process) =>
        ctx.call('/api/v1/workflows/ensure', { method: 'POST', body: JSON.stringify({ scope, ownerId, process }) }),
      save: (id, input) =>
        ctx.call(`/api/v1/workflows/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }),
      setOn: (id, on) =>
        ctx.call(`/api/v1/workflows/${encodeURIComponent(id)}/on`, { method: 'POST', body: JSON.stringify({ on }) }),
      run: (id) => ctx.admin(`/api/v1/workflows/${encodeURIComponent(id)}/run`, { method: 'POST' }),
      decide: (runId, option) =>
        ctx.admin(`/api/v1/runs/${encodeURIComponent(runId)}/decide`, {
          method: 'POST',
          body: JSON.stringify({ option }),
        }),
      cancel: (runId) => ctx.call(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),
    },
    scenes: {
      snapshot: () => ctx.call('/api/v1/scenes'),
      kit: () => {
        kit ??= ctx.call<{ kit: string }>('/api/v1/scenes/kit').then(
          (r) => r.kit,
          (e: unknown) => {
            kit = undefined
            throw e
          },
        )
        return kit
      },
      load: (name, n) => ctx.call(`/api/v1/scenes/${encodeURIComponent(name)}/source?n=${n}`),
      remove: (name) => ctx.call(`/api/v1/scenes/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    },
    video: videoClient(ctx),
    knowledge: createKnowledgeClient(ctx.call, ctx.admin, ctx.base),
    database: databaseClient(ctx.admin),
    drive: driveClient(ctx),
    connections: createConnectionsClient(ctx.admin),
    remoteFiles: createRemoteFilesClient(ctx.admin),
    mail: createMailClient(ctx.call, async (path) => {
      const headers = ctx.token ? { authorization: `Bearer ${ctx.token}` } : undefined
      const r = await deviceFetch(`${ctx.base}${path}`, {
        signal: AbortSignal.timeout(MAIL_MS),
        credentials: 'same-origin',
        ...(headers ? { headers } : {}),
      })
      if (!r.ok) throw new ApiFailure((await r.json()) as ApiError)
      return r
    }),
  }
}

function videoClient(ctx: Transport): PitterClient['video'] {
  return {
    studio: (q) => ctx.call('/api/v1/video/studio', { method: 'POST', body: JSON.stringify(q) }),
    snapshot: async () => {
      const [status, list] = await Promise.all([
        ctx.call<VideoStatus>('/api/v1/video/status'),
        ctx.call<{ jobs: VideoJob[] }>('/api/v1/video/jobs'),
      ])
      return { status, jobs: list.jobs }
    },
    check: (q) => ctx.call('/api/v1/video/check', { method: 'POST', body: JSON.stringify(q) }),
    create: async (q) =>
      (await ctx.call<{ job: VideoJob }>('/api/v1/video/jobs', { method: 'POST', body: JSON.stringify(q) })).job,
    cancel: async (id) =>
      (await ctx.call<{ job: VideoJob }>(`/api/v1/video/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }))
        .job,
    timeline: (id, q) =>
      ctx.call(`/api/v1/video/jobs/${encodeURIComponent(id)}/timeline`, {
        method: 'POST',
        body: JSON.stringify(q),
      }),
    place: (id, q) =>
      ctx.call(`/api/v1/video/jobs/${encodeURIComponent(id)}/place`, {
        method: 'POST',
        body: JSON.stringify(q),
      }),
    cues: (id) => ctx.call(`/api/v1/video/jobs/${encodeURIComponent(id)}/cues`),
    link: async (id, name) => {
      const link = await ctx.call<VideoLink>(`/api/v1/video/jobs/${encodeURIComponent(id)}/link`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      })
      // The server returns only a path. This makes it open in windows attached to a server at another address too.
      return { ...link, url: `${ctx.base}${link.url}` }
    },
  }
}
