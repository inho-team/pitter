import type { Member, Personality } from '@pitter/protocol'

export type MemberDraft = {
  name: string
  role: string
  engine: Member['engine']
  model: string | null
  promptProfile?: import('@pitter/protocol').PromptProfileId | null
  /** 비서만 고른다. */
  effort?: string | null
  personality: Personality
  instructions: string
  teamIds: string[]
}
