import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer } from './helpers.js'

export async function startChannelServer(
  reply: (text: string) => string,
  hold?: Promise<void>,
  foreign = false,
  bots = false,
) {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-channels-test-'))
  const options: unknown[] = []
  const sent = new Map<string, string>()
  const opened: string[] = []
  const t = await startTestServer(
    {
      createEmptyAgentSession: async (_c, a) => {
        options.push(a)
        opened.push(a.sessionId)
      },
      sendToAgent: async (_c, a) => {
        sent.set(a.id, a.text)
        return { sessionId: a.id, delivery: 'submitted' }
      },
      waitForAgent: async () => {
        await hold
        return { status: 'done', outcome: 'success', shared: false }
      },
      readAgent: async (_c, a) => {
        const text = foreign ? 'Separate conversation' : sent.get(a.id)!
        return {
          kind: 'chat',
          limited: false,
          entries: [
            { kind: 'message', role: 'user', text, shortened: false },
            { kind: 'message', role: 'assistant', text: reply(text), shortened: false },
          ],
        }
      },
    },
    { dataDir, ...(bots ? { botsDir: join(dataDir, 'bots') } : {}) },
  )
  return { t, dataDir, options, sent, opened }
}
