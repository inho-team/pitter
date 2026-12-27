import { createHash } from 'node:crypto'

// Keep local paths out of push payloads and PR URLs out of persisted alert keys.
export const reviewKey = (first: string, second: string) =>
  createHash('sha256')
    .update(JSON.stringify([first, second]))
    .digest('hex')
