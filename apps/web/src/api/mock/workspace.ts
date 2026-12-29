import { mockImage, mockVisual } from '../mock-chat.js'
import { type PitterClient } from '../client.js'
import { createMockDevices } from '../mock-device.js'
import { createMockScreen } from '../mock-screen.js'
import { createMockReview } from '../mock-review.js'
import { createMockWorktrees } from '../mock-worktrees.js'
import { createMockSpeech } from '../mock-speech.js'
import { trees } from './fixtures.js'
import { type MockContext } from './context.js'

export function workspaceApi(
  ctx: MockContext,
): Pick<
  PitterClient,
  | 'review'
  | 'devices'
  | 'screen'
  | 'visual'
  | 'linkPreview'
  | 'terminalImage'
  | 'chatImage'
  | 'holdFile'
  | 'terminalFile'
  | 'terminalRunning'
  | 'renameTerminal'
  | 'speech'
  | 'worktrees'
  | 'git'
  | 'files'
> {
  const automatic = new Map<string, string>()
  return {
    ...ctx.files,
    review: createMockReview(ctx.files.git),
    devices: createMockDevices(),
    screen: createMockScreen(),
    visual: async (_h, _s, file) => mockVisual(file),
    linkPreview: async (host, url) => {
      window.dispatchEvent(new CustomEvent('pitter-mock-preview', { detail: { host, url } }))
      return url === 'https://example.com/report'
        ? {
            url,
            title: '지역별 결과 보고서',
            description: '지역별 지표와 지난주 대비 변화를 확인합니다.',
            siteName: 'Example',
            imageDataUrl: null,
            faviconDataUrl: null,
          }
        : null
    },
    terminalImage: async (_host, key, index) => (key.startsWith('mock-image-') ? mockImage(index) : { ok: false }),
    chatImage: async (_h, _s, _item, index) => mockImage(index),
    holdFile: async (file) => {
      const id = crypto.randomUUID()
      ctx.heldNames.set(id, file.name)
      return { id }
    },
    terminalFile: async (_h, _w, file) => ({ path: `/tmp/pitter/${file.name}` }),
    terminalRunning: async () => ({ state: 'running', program: 'node' }),
    renameTerminal: async (hostId, terminalId, title) => {
      const term = trees[hostId]
        ?.flatMap((r) => r.worktrees)
        .flatMap((w) => w.terminals)
        .find((t) => t.id === terminalId)
      if (!term) return
      if (!automatic.has(terminalId)) automatic.set(terminalId, term.title)
      term.title = title.trim() || automatic.get(terminalId)!
    },
    speech: createMockSpeech(),
    worktrees: createMockWorktrees(
      trees,
      ctx.emit,
      ctx.admin,
      (host, repo) => (repo === 'krill' ? ctx.sampleProject(host).values.worktreeBaseRef || undefined : undefined),
      (h, r) => (r === 'krill' ? ctx.hooks.get(JSON.stringify([h, 'demo']))?.fields.setupRunPolicy : undefined),
    ),
  }
}
