import { beforeEach, vi } from 'vitest'
import { Modal, insets, click } from './native'
import { EMPTY } from '../src/state/lists'

export const photos = vi.fn()
export const documents = vi.fn()
export const upload = vi.fn()
export const image = vi.fn()
export const stored = vi.fn()
export const headers = { authorization: 'Bearer unit' }
export const hold = vi.fn((name) => ({ uri: 'https://unit.invalid/' + encodeURIComponent(name), headers }))
const chat = { image, hold }
export const session = { hostId: 'host', sessionId: 'session' }
export const live = {
  post: vi.fn(() => true),
  say: vi.fn(),
  stop: vi.fn(),
  queue: vi.fn(),
  approve: vi.fn(),
  answer: vi.fn(),
}
export const connection = { lists: EMPTY, live }
export const go = vi.fn()
export const data = { asks: [], rooms: {}, keyboard: false }
export const file = (name, size) => ({ name, uri: 'file:///cache/' + name, size })
export const chosen = (...assets) => ({ canceled: false, assets })
export const held = (id) => ({ status: 200, body: JSON.stringify({ id }) })

export const manipulate = vi.fn((uri, { maxWidth }) => ({
  release() {},
  renderAsync: async () => ({ release() {}, saveAsync: async () => ({ uri: 'file:///preview-' + maxWidth + '.jpg' }) }),
}))
vi.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate }, SaveFormat: { JPEG: 'jpeg' } }))
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: photos,
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current', Compatible: 'compatible' },
}))
vi.mock('expo-document-picker', () => ({ getDocumentAsync: documents }))
vi.mock('expo-file-system', () => ({
  Paths: { document: 'file:///documents' },
  Directory: class {
    exists = true
    create() {}
  },
  File: class {
    size = 123
    exists = true
    async write() {}
    async move(to) {
      this.uri = to.uri
    }
    delete() {
      this.exists = false
    }
    constructor(uri, name) {
      this.uri = name ? 'file:///cache/' + name : uri
    }
    upload(url, options) {
      return upload(this.uri, url, options)
    }
  },
}))
vi.mock('../src/state/device-storage', () => ({ deviceStorage: { write: stored } }))
vi.mock('../src/connection/api', async (original) => ({ ...(await original()), chat: () => ({ ...chat }) }))
vi.mock('../src/connection/provider', () => ({
  useConnection: () => connection,
  useAsks: () => data.asks,
  useRooms: () => data.rooms,
  useTalk: () => data.talk ?? { phase: 'loading', items: [], working: false },
}))
vi.mock('../src/ui/app-lock', () => ({ CoveredModal: Modal }))
vi.mock('../src/ui/columns', () => ({
  useEdge: () => 16,
  useWindowInsets: () => insets,
  useGo: () => go,
  useOpened: () => undefined,
  useShowTab: () => vi.fn(),
  useSide: () => false,
}))
vi.mock('../src/ui/suggest', () => ({ useSuggest: () => ({ input: {} }) }))
vi.mock('../src/ui/use-keyboard', () => ({ useKeyboardOpen: () => data.keyboard }))

beforeEach(async () => {
  const { Outbox } = await import('../src/state/outbox')
  const { Live } = await import('../src/state/live')
  connection.outbox = new Outbox(new Live())
  connection.outbox.start({ read: () => [], write: vi.fn(), size: (p) => p.size ?? 1, save: vi.fn(), remove: vi.fn() })
  connection.session = { kind: 'paired', credentials: { token: 'unit' } }
  connection.phase = { kind: 'connected' }
  connection.lists = EMPTY
  data.asks = []
  data.keyboard = false
  for (const mock of [photos, documents, upload, image, ...Object.values(live)]) mock.mockReset()
  const { drafts } = await import('../src/state/device-drafts')
  drafts.clear()
  const { gate } = await import('../src/state/press')
  gate.changed()
})

// Resolve Date.now at the time of each tap, including after Vitest reinstalls its fake clock.
vi.mock('../src/state/press', async (original) => {
  const press = await original()
  return { ...press, gate: new press.PressGate(() => Date.now()) }
})

export async function messageAction(label, scope) {
  await click('talk.messageActions', scope)
  await click(label, scope)
}
