import { translator } from '../../i18n/tables.js'
import { mockPersonal } from '../mock-personal.js'
import { applyChannelAction, memoryCommand, type ConversationSummary, DEFAULT_ASSISTANT } from '@pitter/protocol'
import { createMockBotTools } from '../mock-bot-tools.js'
import { type PitterClient } from '../client.js'
import { DEFAULT_PERSONALITY, type ChannelMessage } from '@pitter/protocol'
import { type MockContext } from './context.js'
import { demoReply } from './demo-send.js'

export function collaborationApi(ctx: MockContext): Pick<PitterClient, 'botTools' | 'channels' | 'teams'> {
  const summaries: ConversationSummary[] = []
  const personal = mockPersonal(summaries)
  return {
    botTools: createMockBotTools(ctx.teams.members[0]?.id),
    channels: {
      skills: async () => {
        const t = translator(typeof document !== 'undefined' && document.documentElement.lang === 'ko' ? 'ko' : 'en')
        return [
          { name: 'agent-browser', description: t('demo.skill.agent-browser') },
          { name: 'code-review', description: t('demo.skill.code-review') },
          { name: 'hangul', description: t('demo.skill.hangul') },
          { name: 'release-notes', description: t('demo.skill.release-notes') },
          { name: 'video-pipeline', description: t('demo.skill.video-pipeline') },
          { name: 'video-qa', description: t('demo.skill.video-qa') },
        ]
      },
      list: async (revision) => (revision === ctx.channels.revision ? null : structuredClone(ctx.channels)),
      act: async (action) => {
        if (action.kind === 'post' && action.roomId.startsWith('dm:')) {
          const command = memoryCommand(action.text)
          if (command) {
            await personal(command)
            return structuredClone(ctx.channels)
          }
        }
        const next = structuredClone(ctx.channels)
        applyChannelAction(next, action, ctx.teams.members, ctx.teams.teams)
        for (const r of next.runs.filter((r) => r.state === 'queued')) {
          const msg = next.messages.find((x) => x.id === r.messageId)!
          const m = ctx.teams.members.find((x) => x.id === r.memberId)!
          if (r.ref) {
            let binding = next.sessions.find((x) => x.threadId === msg.threadId && x.memberId === m.id)
            if (!binding) {
              binding = {
                ...r.ref,
                sessionId: crypto.randomUUID(),
                threadId: msg.threadId,
                roomId: msg.roomId,
                memberId: m.id,
                agent: m.engine,
              }
              next.sessions.push(binding)
            }
            r.sessionId = binding.sessionId
          }
          r.state = 'done'
          next.messages.push({
            id: crypto.randomUUID(),
            author: m.id,
            name: m.name,
            threadId: msg.threadId,
            roomId: msg.roomId,
            text: ctx.chat?.demo ? demoReply(ctx.chat.demo.lang, msg.text) : '[Mock] ' + m.name + ' · ' + msg.text,
            ...(r.sessionId ? { sessionId: r.sessionId } : {}),
            // 화면 시험이 넣어 둔 답(e2e/channels-mock.spec.ts).
            ...(window as { pitterMockAnswer?: Pick<ChannelMessage, 'text' | 'parts'> }).pitterMockAnswer,
            at: Date.now(),
            targets: [],
            runId: r.id,
          })
        }
        ctx.channels = next
        return structuredClone(ctx.channels)
      },
    },
    teams: {
      list: async () => ctx.teams,
      createTeam: async (input) => {
        const id = `t${Date.now()}`
        ctx.teams = {
          ...ctx.teams,
          teams: [
            ...ctx.teams.teams,
            {
              id,
              owns: '',
              memberIds: [],
              leadId: null,
              defaultSpace: null,
              pickUp: 'label',
              workflow: 'review',
              createdAt: Date.now(),
              ...input,
            },
          ],
        }
        return ctx.teams
      },
      patchTeam: async (id, p) =>
        (ctx.teams = { ...ctx.teams, teams: ctx.teams.teams.map((t) => (t.id === id ? { ...t, ...p } : t)) }),
      deleteTeam: async (id) => (ctx.teams = { ...ctx.teams, teams: ctx.teams.teams.filter((t) => t.id !== id) }),
      createMember: async (input) => {
        const { teamIds, model, ...rest } = input
        const id = `m${Date.now()}`
        ctx.teams = {
          teams: ctx.teams.teams.map((t) => (teamIds?.includes(t.id) ? { ...t, memberIds: [...t.memberIds, id] } : t)),
          members: [
            ...ctx.teams.members,
            {
              id,
              color: '#D0694A',
              role: '',
              personality: DEFAULT_PERSONALITY,
              instructions: '',
              createdAt: Date.now(),
              ...rest,
              ...(model ? { model } : {}),
            },
          ],
        }
        return ctx.teams
      },
      patchMember: async (id, p) => {
        const { teamIds, personality, model, ...rest } = p
        ctx.teams = {
          ...ctx.teams,
          teams: teamIds
            ? ctx.teams.teams.map((t) => ({
                ...t,
                memberIds: teamIds.includes(t.id)
                  ? [...new Set([...t.memberIds, id])]
                  : t.memberIds.filter((x) => x !== id),
              }))
            : ctx.teams.teams,
          members: ctx.teams.members.map((m) =>
            m.id === id
              ? { ...m, ...rest, ...(model ? { model } : {}), personality: { ...m.personality, ...personality } }
              : m,
          ),
        }
        return ctx.teams
      },
      patchAssistant: async ({ personality, model, effort, ...rest }) => {
        const now = ctx.teams.assistantBot ?? DEFAULT_ASSISTANT
        const picked = { ...now, ...rest, personality: { ...now.personality, ...personality } }
        if (model !== undefined) picked.model = model ?? undefined
        if (effort !== undefined) picked.effort = effort ?? undefined
        const others = ctx.teams.members.filter((m) => m.id !== picked.id)
        return (ctx.teams = { ...ctx.teams, members: [...others, picked], assistantBot: picked })
      },
      personal,
      renewAssistant: async (summary) => {
        if (summary) summaries.unshift({ ...summary, id: crypto.randomUUID(), at: Date.now() })
        const { assistant, assistantPast = [], ...rest } = ctx.teams
        return (ctx.teams = assistant ? { ...rest, assistantPast: [assistant, ...assistantPast] } : ctx.teams)
      },
      deleteMember: async (id) => {
        // 서버처럼 그 팀원의 티켓을 미배정으로 돌린다.
        if (ctx.tickets.some((t) => t.assigneeId === id)) {
          ctx.tickets = ctx.tickets.map((t) => (t.assigneeId === id ? { ...t, assigneeId: null } : t))
          ctx.ticketSnap()
        }
        return (ctx.teams = {
          teams: ctx.teams.teams.map((t) => ({
            ...t,
            memberIds: t.memberIds.filter((x) => x !== id),
            leadId: t.leadId === id ? null : t.leadId,
          })),
          members: ctx.teams.members.filter((m) => m.id !== id),
        })
      },
    },
  }
}
