import {
  type MemberInput,
  type MemberPatch,
  type TeamInput,
  type TeamPatch,
  type TicketInput,
  type TicketPatch,
  type NoteInput,
  type ApprovedSummary,
  type AssistantPatch,
} from '@pitter/protocol'
import type { StoreContext } from './context.js'

export function teamsActions(ctx: StoreContext) {
  return {
    createTeam: (input: TeamInput) => ctx.teamsCall(ctx.client.teams.createTeam(input)),
    patchTeam: (id: string, p: TeamPatch) => ctx.teamsCall(ctx.client.teams.patchTeam(id, p)),
    deleteTeam: (id: string) => ctx.teamsCall(ctx.client.teams.deleteTeam(id)),
    createMember: (input: MemberInput) => ctx.teamsCall(ctx.client.teams.createMember(input)),
    patchMember: (id: string, p: MemberPatch) => ctx.teamsCall(ctx.client.teams.patchMember(id, p)),
    deleteMember: (id: string) => ctx.teamsCall(ctx.client.teams.deleteMember(id)),
    personal: ctx.client.teams.personal,
    patchAssistant: (p: AssistantPatch) => ctx.teamsCall(ctx.client.teams.patchAssistant(p)),
    /** 비서와 새 대화로 시작한다. 앞 대화는 닫지 않는다. */
    renewAssistant: (summary?: ApprovedSummary) => ctx.teamsCall(ctx.client.teams.renewAssistant(summary)),
    /** 메모를 달고 고치고 지운다. 실패하면 알리고 false를 준다(쓰던 글을 지우지 않게). */
    addNote: (input: NoteInput) => ctx.notesCall(ctx.client.notes.create(input)),
    editNote: (id: string, text: string) => ctx.notesCall(ctx.client.notes.edit(id, text)),
    deleteNote: (id: string) => ctx.notesCall(ctx.client.notes.delete(id)),
    createTicket: (input: TicketInput) => ctx.ticketsCall(ctx.client.tickets.create(input)),
    commentTicket: (id: string, body: string, answerTo?: string) =>
      ctx.ticketsCall(ctx.client.tickets.comment(id, body, answerTo)),
    patchTicket: (id: string, p: TicketPatch) => ctx.ticketsCall(ctx.client.tickets.patch(id, p)),
    deleteTicket: (id: string) => ctx.ticketsCall(ctx.client.tickets.delete(id)),
    /** 주인의 워크플로우를 (없으면 틀로) 만들고 id를 돌려준다. */
  }
}
