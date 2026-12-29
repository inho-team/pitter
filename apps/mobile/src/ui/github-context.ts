import { createContext, type ReactNode } from 'react'
import type { Preview } from '@pitter/recovery'

// A root recovery screen can still prepare a browser report without a paired server.
export const GitHubControls = createContext<((preview?: Preview) => ReactNode) | null>(null)
