import { mockDatabase } from '../mock-database.js'
import { type PitterClient } from '../client.js'
import { createMockMail } from '../mock-mail.js'
import { demoStudio } from '../demo-studio.js'
import { createMockPaperTrades } from '../mock-paper-trades.js'
import { createMockVideo } from '../mock-video.js'
import { createMockKnowledge } from '../mock-knowledge.js'
import { mockLogs } from '../mock-logs.js'
import { mockMachine } from '../mock-machine.js'
import { mockUsage, MOCK_VAPID } from './fixtures.js'
import { type MockContext } from './context.js'

export function servicesApi(
  ctx: MockContext,
): Pick<
  PitterClient,
  | 'browser'
  | 'push'
  | 'usage'
  | 'scenes'
  | 'video'
  | 'knowledge'
  | 'database'
  | 'connections'
  | 'remoteFiles'
  | 'mail'
  | 'logs'
  | 'machine'
  | 'paperTrades'
> {
  return {
    // 시안 화면에는 데스크톱 통로가 없어 브라우저 탭이 생기지 않는다.
    browser: {
      open: async (url) => ({ id: 'me-p' + ++ctx.pageCounter, url, title: '', loading: false, canGoBack: false }),
      openDoc: async (doc) => ({
        id: 'me-p' + ++ctx.pageCounter,
        url: '',
        title: doc.path,
        loading: false,
        canGoBack: false,
        doc,
      }),
      createProfile: async (name) => ({ id: 'p1', name }),
      renameProfile: async () => {},
      deleteProfile: async () => {},
      switchProfile: async () => {},
      navigate: async () => {},
      act: async () => ({}),
      reopen: async () => null,
      history: async () => [],
      forget: async () => {},
      setSearch: async () => {},
      setPrefs: async () => {},
      top: async () => [],
      icon: async () => undefined,
      permissions: async () => [],
      setPermission: async () => {},
      clearData: async () => {},
      importSources: async () => [],
      importSites: async () => ({ sites: [] }),
      import: async () => ({}),
      importFile: async () => ({}),
      servers: async () => [],
      download: async () => {},
      back: async () => {},
      reload: async () => {},
      close: async () => {},
      reclaim: async () => {},
      finishSpace: async () => {},
      takeSpace: async () => {},
      watch: () => ({ send: () => {}, close: () => {} }),
      returnSpace: async () => {},
      answerSpace: async () => {},
      pick: async () => null,
      pickStep: async () => null,
      mark: async () => {},
      send: async () => {},
      resetLogin: async () => {},
    },
    push: {
      // 가짜 API: 구독만 기억한다(실제 푸시는 보내지 않는다).
      status: async () => ({ publicKey: MOCK_VAPID, subscribed: ctx.pushOn }),
      subscribe: async () => ({ publicKey: MOCK_VAPID, subscribed: (ctx.pushOn = true) }),
      unsubscribe: async () => ({ publicKey: MOCK_VAPID, subscribed: (ctx.pushOn = false) }),
      test: async () => {},
    },
    usage: async (hostId) => mockUsage(hostId),
    scenes: ctx.scenes.client,
    video: {
      ...createMockVideo(ctx.emit),
      ...(import.meta.env.VITE_PITTER_DEMO === '1'
        ? { studio: demoStudio(new URLSearchParams(location.search).get('lang') === 'ko' ? 'ko' : 'en') }
        : {}),
    },
    knowledge: createMockKnowledge(ctx.emit, (id) => ctx.heldNames.get(id), ctx.admin),
    database: mockDatabase(),
    connections: ctx.connections.client,
    remoteFiles: ctx.connections.files,
    mail: createMockMail(ctx.emit),
    logs: mockLogs(),
    machine: mockMachine(ctx.chat),
    paperTrades: createMockPaperTrades(),
  }
}
