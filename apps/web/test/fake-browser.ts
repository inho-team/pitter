import type {
  BrowserScreenInput,
  BrowserSend,
  BrowserSitePermissions,
  BrowserVisit,
  BrowserMark,
  PickedElement,
} from '@pitter/protocol'
import { type BrowserScreenHandlers, type PitterClient } from '../src/api/client.js'

/** 공간 화면에 붙은 연결 하나. */
export type FakeScreen = {
  pageId: string
  handlers: BrowserScreenHandlers
  sent: BrowserScreenInput[]
  closed: boolean
}

export function fakeBrowser() {
  const browserCalls: string[] = []
  const permissions: BrowserSitePermissions[] = []
  /** 방문 기록. 시험이 채운다. */
  const visits: BrowserVisit[] = []
  const screens: FakeScreen[] = []
  const picks: ((e: PickedElement | null) => void)[] = []
  /** 바깥이나 안으로 옮길 때 차례로 줄 요소. */
  const steps: PickedElement[] = []
  const marks: BrowserMark[][] = []
  const elements: BrowserSend[] = []
  const browserFail: { error?: Error } = {}
  const browser = async (call: string) => {
    browserCalls.push(call)
    if (browserFail.error) throw browserFail.error
  }
  const api = {
    browser: {
      open: async (url) => {
        await browser(`open ${url}`)
        return { id: 'me-p1', url, title: '', loading: true, canGoBack: false }
      },
      openDoc: async (doc) => {
        await browser(`open doc ${doc.path}`)
        return { id: 'me-p1', url: 'pitter-preview://a/', title: '', loading: true, canGoBack: false, doc }
      },
      createProfile: async (name) => {
        await browser(`create profile ${name}`)
        return { id: 'new', name }
      },
      renameProfile: (id, name) => browser(`rename profile ${id} ${name}`),
      deleteProfile: (id) => browser(`delete profile ${id}`),
      switchProfile: (id, to) => browser(`switch ${id} ${to}`),
      navigate: (id, url, _typed, host) =>
        browser(`navigate ${id} ${url}${host && host !== 'h1' ? ` on ${host}` : ''}`),
      act: async (id, a) => {
        await browser(`act ${id} ${JSON.stringify(a)}`)
        return a.do === 'find' ? { active: a.next ? 2 : 1, total: 3 } : {}
      },
      reopen: async () => {
        await browser('reopen')
        return null
      },
      history: async (q, limit) => {
        const text = q.toLowerCase()
        return visits.filter((v) => `${v.title} ${v.url}`.toLowerCase().includes(text)).slice(0, limit)
      },
      forget: async (url) => {
        await browser(`forget ${url ?? 'all'}`)
        visits.splice(0, visits.length, ...(url ? visits.filter((v) => v.url !== url) : []))
      },
      setSearch: (engine) => browser(`search ${engine}`),
      setPrefs: (p) => browser(`prefs ${JSON.stringify(p)}`),
      top: async () => visits.slice(0, 8),
      icon: async () => undefined,
      permissions: async () => permissions,
      setPermission: async ({ origin, kind, allow }) => {
        await browser(`permit ${origin} ${kind} ${allow}`)
        const site = permissions.find((s) => s.origin === origin)
        if (site && allow === null) delete site.answers[kind]
        else if (site && allow !== null) site.answers[kind] = allow
      },
      clearData: () => browser('clear data'),
      importSources: async () => [
        {
          id: 'chrome',
          name: 'Google Chrome',
          profiles: [
            { id: 'Default', name: '나', account: 'me@example.com' },
            { id: 'Profile 1', name: '일' },
          ],
        },
        { id: 'safari', name: 'Safari', profiles: [{ id: 'default', name: 'Safari' }] },
      ],
      importSites: async (source) =>
        source === 'safari'
          ? { sites: [], failed: 'no_access' }
          : { sites: ['github.com', 'example.com', 'linear.app'].map((site, i) => ({ site, cookies: 9 - i })) },
      import: async (a) => {
        await browser(`import ${JSON.stringify(a)}`)
        return {
          ...(a.cookies ? { cookies: { imported: 7, skipped: 1, locked: 2 } } : {}),
          ...(a.history ? { history: { failed: 'busy' } } : {}),
        }
      },
      importFile: async (text, into) => {
        await browser(`import file ${text} ${into}`)
        return { cookies: { imported: 1, skipped: 0, locked: 0 } }
      },
      servers: async (ports) =>
        ports.map((port) => ({ port, url: `http://localhost:${port}/`, title: `서버 ${port}` })),
      download: (id, a) => browser(`download ${id} ${a}`),
      back: (id) => browser(`back ${id}`),
      reload: (id) => browser(`reload ${id}`),
      close: (id) => browser(`close ${id}`),
      reclaim: (id) => browser(`reclaim ${id}`),
      finishSpace: (id) => browser(`finish ${id}`),
      takeSpace: (id, remote) => browser(`take ${id}${remote ? ' remote' : ''}`),
      watch: (pageId, handlers) => {
        const c: FakeScreen = { pageId, handlers, sent: [], closed: false }
        screens.push(c)
        return { send: (m) => void c.sent.push(m), close: () => void (c.closed = true) }
      },
      returnSpace: (id, save) => browser(`return ${id}${save ? ` ${save}` : ''}`),
      answerSpace: (id, ask, allow) => browser(`answer ${id} ${ask} ${allow}`),
      resetLogin: () => browser('reset login'),
      pick: async (id, signal) => {
        await browser(`pick ${id}`)
        return new Promise((ok, no) => {
          picks.push(ok)
          signal.addEventListener('abort', () => {
            browserCalls.push(`cancel ${id}`)
            no(signal.reason as Error)
          })
        })
      },
      pickStep: async (id, s) => {
        await browser(`step ${id} ${s.from} ${s.to}`)
        return steps.shift() ?? null
      },
      mark: async (_id, m) => void marks.push(m),
      send: async (m) => {
        await browser('send')
        elements.push(m)
      },
    },
  } satisfies Partial<PitterClient>
  return {
    api,
    controls: {
      browserCalls,
      permissions,
      visits,
      /** 고르기를 끝내는 손과, 채팅에 보낸 요소. */
      picks,
      steps,
      marks,
      elements,
      screens,
      browserFail,
    },
  }
}
