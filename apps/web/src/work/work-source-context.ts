import { createContext } from 'react'
export type WorkSource = (at: {
  hostId: string
  sessionId: string
}) => { label: string; thread: (() => void) | undefined; open: (() => void) | undefined } | undefined
export const WorkSourceContext = createContext<WorkSource | undefined>(undefined)
