import type { Prompt } from './image-references.js'
import type { ReplyTarget } from './reply.js'

export type DraftSnapshot = {
  prompt: Prompt & { recalled?: string | undefined }
  reply: ReplyTarget | undefined
  files: File[]
}

export type DraftMemory = {
  current: DraftSnapshot | undefined
  save(value: DraftSnapshot): void
}
