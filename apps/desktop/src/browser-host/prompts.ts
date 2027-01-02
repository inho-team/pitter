import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { BROWSER_PROMPT } from '../commands.js'
import { type Page, type AskAnswer, type NewAsk, type HostState, type HostRuntime } from './contracts.js'

export function createPrompts(state: HostState, runtime: () => HostRuntime) {
  /** Certificates of this computer the user chose to trust. Forgotten when the app quits. */
  const trusted = new Set<string>()
  app.on('certificate-error', (e, wc, url, _error, cert, done) => {
    const p = runtime().pageOf(wc)
    const host = URL.parse(url)?.host
    if (!p || !host) return
    if (trusted.has(`${host} ${cert.fingerprint}`)) {
      e.preventDefault()
      return done(true)
    }
    p.cert = { host, fingerprint: cert.fingerprint }
  })

  // Unless told otherwise, Electron sends the first certificate automatically. Never send my certificate to any page.
  app.on('select-client-certificate', (e, wc, _url, _list, done) => {
    if (!runtime().pageOf(wc)) return
    e.preventDefault()
    done()
  })

  // Sites that ask for a password (HTTP auth). If unanswered, Electron cancels the request.
  app.on('login', (e, wc, details, auth, done) => {
    const p = runtime().pageOf(wc)
    const route = p && runtime().routes.get(p.jar)
    if (auth.isProxy && route) {
      e.preventDefault()
      return void route.then(
        (r) => (runtime().isRoute(auth, r) ? done(r.user, r.password) : done()),
        () => done(),
      )
    }
    const from = runtime().origin(details.url)
    if (
      auth.isProxy ||
      !p ||
      !wc ||
      !(p.owner === 'user' || (runtime().byUser(p) && p.placed)) ||
      !/^https?:/.test(from)
    )
      return
    // Keeps images of other sites embedded in the page from asking for a password.
    if (!details.isRequestForNavigation && from !== runtime().origin(wc.getURL())) return
    const asked = openAsk(
      p,
      { kind: 'auth', from, ...(details.firstAuthAttempt ? {} : { retry: true as const }) },
      (a) => (a.ok ? done(a.user ?? '', a.password ?? '') : done()),
      `${from} ${auth.scheme} ${auth.realm}`,
    )
    if (asked) e.preventDefault()
  })

  /** Shows the page's dialog. If something else is being asked or it was dismissed, does not show it and returns false. */
  const openAsk = (p: Page, view: NewAsk, answer: (a: AskAnswer) => void, key = ''): boolean => {
    if (p.ask && key && p.ask.key === key) {
      p.ask.answer.push(answer)
      return true
    }
    if (p.ask || p.quiet) console.error('[1420]', Date.now(), 'openRefused', !!p.ask, !!p.quiet, JSON.stringify(view))
    if (p.ask || p.quiet || runtime().pages.get(p.id) !== p) return false
    p.ask = { view: { ...view, id: randomUUID() }, key, answer: [answer] }
    console.error('[1420]', Date.now(), 'open', p.ask.view.id.slice(0, 4), JSON.stringify(view))
    state.events?.state(p.id, { prompt: p.ask.view })
    return true
  }
  const settle = (p: Page, a: AskAnswer) => {
    const { ask } = p
    if (!ask) return
    delete p.ask
    console.error('[1420]', Date.now(), 'settle', ask.view.id.slice(0, 4), JSON.stringify(a), new Error().stack?.split('\n')[2]?.trim())
    if (runtime().pages.get(p.id) === p) state.events?.state(p.id, { prompt: null })
    for (const f of ask.answer) f(a)
    for (const next of p.turns.splice(0)) next()
  }
  /** alert, confirm, prompt. Electron's dialogs block the whole app and do not support prompt, so they are shown over the page. */
  const takeDialogs = (p: Page) => {
    // Not a public event. A test checks it when Electron is upgraded.
    const wc = p.view.webContents as unknown as NodeJS.EventEmitter
    wc.removeAllListeners('-run-dialog')
    wc.on(
      '-run-dialog',
      (
        info: {
          frame?: { origin?: string } | null
          dialogType: string
          messageText: string
          defaultPromptText: string
        },
        done: (ok: boolean, text: string) => void,
      ) => {
        // State which frame asked, so another site embedded in the page cannot pose as this site.
        const from = info.frame?.origin ?? runtime().origin(p.view.webContents.getURL())
        const { messageText: text } = info
        const kind = info.dialogType === 'confirm' || info.dialogType === 'prompt' ? info.dialogType : 'alert'
        const shown = openAsk(
          p,
          kind === 'prompt' ? { kind, from, text, value: info.defaultPromptText } : { kind, from, text },
          (a) => done(a.ok, a.ok ? (a.text ?? '') : ''),
        )
        if (!shown) done(false, '')
      },
    )
    p.view.webContents.ipc.on(BROWSER_PROMPT, (e, text: unknown, value: unknown) => {
      const from = e.senderFrame?.origin ?? ''
      const shown = openAsk(p, { kind: 'prompt', from, text: String(text), value: String(value) }, (a) => {
        e.returnValue = a.ok ? (a.text ?? '') : null
      })
      if (!shown) e.returnValue = null
    })
    wc.on('-cancel-dialogs', () => console.error('[1420]', Date.now(), 'cancel', p.ask?.view.id.slice(0, 4)))
    wc.on('-cancel-dialogs', () => p.ask?.view.kind !== 'auth' && settle(p, { ok: false }))
  }

  return { trusted, openAsk, settle, takeDialogs }
}
