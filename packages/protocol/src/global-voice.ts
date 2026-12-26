import * as z from 'zod'

export const GlobalVoiceOptions = z.strictObject({
  enabled: z.boolean(),
  host: z.string().max(256),
  key: z.string().regex(/^(Shift\+)?[A-Z]$/),
  mode: z.enum(['auto', 'hold', 'toggle']),
  language: z.enum(['auto', 'ko', 'en', 'ja', 'zh']),
  cloud: z.boolean(),
  review: z.boolean(),
  destination: z.enum(['cursor', 'assistant']).default('cursor'),
})
export type GlobalVoiceOptions = z.infer<typeof GlobalVoiceOptions>
export const voiceDefaults: GlobalVoiceOptions = {
  enabled: false,
  host: '',
  key: 'E',
  mode: 'auto',
  language: 'auto',
  cloud: false,
  review: false,
  destination: 'cursor',
}
export type VoiceStatus = { options: GlobalVoiceOptions; access: boolean; microphone: string; registered: boolean }
export type VoiceCommand =
  | { id: string; op: 'start'; options: GlobalVoiceOptions }
  | { id: string; op: 'finish' | 'cancel' | 'inserted' | 'draft' }
export const VoiceReply = z.discriminatedUnion('op', [
  z.strictObject({
    id: z.string().uuid(),
    op: z.literal('meter'),
    level: z.number().min(0).max(1),
    preview: z.string().max(120),
  }),
  z.strictObject({ id: z.string().uuid(), op: z.literal('result'), text: z.string() }),
  z.strictObject({ id: z.string().uuid(), op: z.enum(['failed', 'finishing', 'setup', 'drafted', 'draftFailed']) }),
])
export type VoiceReply = z.infer<typeof VoiceReply>
export type VoiceBridge = {
  settings(action?: GlobalVoiceOptions | 'access' | 'microphone'): Promise<VoiceStatus>
  onCommand(cb: (command: VoiceCommand) => void): () => void
  reply(value: VoiceReply): void
}
