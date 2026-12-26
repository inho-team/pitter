import type { ToolData } from '@pitter/protocol'
export type McpPage = Extract<ToolData, { page: 'mcp' }>
export type McpMode =
  | { op: 'add' | 'files' | 'sessions' | 'discover' }
  | { op: 'check' | 'details' | 'login' | 'logout' | 'remove'; item: McpPage['items'][number] }
