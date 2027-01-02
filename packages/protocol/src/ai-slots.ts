export type SlotWait = 'answer' | 'approval' | 'worker' | 'ci' | 'build' | 'device'
export type SlotRequest = {
  id: string
  sessionId: string
  worktreeId: string
  direct: boolean
  coordinator: boolean
  urgent: boolean
  since: number
  reason?: SlotWait
}
export type SlotStatus = {
  hostId: string
  configured: number | 'auto'
  limit: number
  pressure: 'critical' | 'busy' | 'unknown' | 'normal' | 'idle'
  running: SlotRequest[]
  queue: SlotRequest[]
  waiting: SlotRequest[]
  external: SlotRequest[]
  review: string[]
  externalAgents: string[]
  resources: { build: { used: number; limit: number } | null; device: { used: number; limit: number } | null }
}
export type SlotAction =
  | { op: 'urgent' | 'cancel'; id: string }
  | { op: 'configure'; limit: number | 'auto' }
  | { op: 'external'; agent: string; enabled: boolean }
