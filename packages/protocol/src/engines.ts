import * as z from 'zod'

export const ENGINES = ['claude', 'codex', 'antigravity'] as const
export const isRetiredAgent = (id: string) => id.trim().toLowerCase() === 'gemini'

// Older clients and settings used this id. Only persisted configuration may migrate it.
export const StoredEngine = z.enum([...ENGINES, 'gemini'])
export const currentEngine = (engine: z.infer<typeof StoredEngine>) => (engine === 'gemini' ? 'antigravity' : engine)
