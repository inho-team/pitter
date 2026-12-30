import type { SpawnOptions } from 'node:child_process'
import { vi } from 'vitest'

// Windows cannot launch the fixture by its shebang. Keep the real child, pipes and timeout.
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>()
  if (process.platform !== 'win32') return original
  return {
    ...original,
    spawn(command: string, args: string[], options: SpawnOptions) {
      if (command.endsWith('\\fake-unity.mjs')) return original.spawn(process.execPath, [command, ...args], options)
      return original.spawn(command, args, options)
    },
  }
})
