import type { DebugRequest, DebugReply, DebugProfile, DebugBreakpoint } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
export type DebugApi = (req: DebugRequest) => Promise<DebugReply>
export type RunProps = { project: string; store: PitterStore; debug: DebugApi; active: boolean }
export type Start = (profile: DebugProfile, point?: DebugBreakpoint, parent?: string) => void
