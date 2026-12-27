export type LiveChange = { kind: 'skill' | 'profile' | 'template' | 'bot-file'; name: string }
export type LiveMessage = { v: 1; type: 'live.changed' } & LiveChange
