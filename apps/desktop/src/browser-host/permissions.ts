import { app, webContents } from 'electron'
import {
  type Page,
  isMine,
  type AskAnswer,
  type NewAsk,
  GESTURE_MS,
  AGENT_ASKS,
  ACCOUNT_MS,
  isPermission,
  type HostState,
  type HostRuntime,
} from './contracts.js'

export function createPermissions(state: HostState, host: () => HostRuntime) {
  const origin = (url: string) => URL.parse(url)?.origin ?? ''
  const recent = (p: Page) => Date.now() - p.input.at < GESTURE_MS

  /** A page the user can see and answer. Permissions and opening other apps belong to this computer, so they are denied without asking the phone. */
  const seen = (p: Page) => p.placed || host().lent.has(p.id)
  /** Asks over the page and waits for the answer. Waits its turn if something else is being asked, and does not ask if the document changes meanwhile. */
  const askOver = async (p: Page, view: NewAsk): Promise<AskAnswer> => {
    const { doc } = p
    while (p.ask) await new Promise<void>((r) => p.turns.push(r))
    if (p.doc !== doc || !seen(p)) return { ok: false }
    return new Promise((done) => host().openAsk(p, view, done) || done({ ok: false }))
  }

  /**
   * Permissions are asked only while the page is visible and remembered per site and kind.
   * The service stores answers for my tabs. Answers for agent spaces are kept here only until the app quits.
   */
  const spaceAnswers = new Map<string, boolean>()
  const answered = (spaceId: string, from: string, kind: string) =>
    isMine(spaceId) ? state.events?.answered(from, kind) : spaceAnswers.get(keyOf(spaceId, from, kind))
  const remember = (spaceId: string, from: string, kinds: string[], ok: boolean) => {
    if (isMine(spaceId)) return state.events?.remember(from, kinds, ok)
    for (const k of kinds) spaceAnswers.set(keyOf(spaceId, from, k), ok)
  }
  const keyOf = (spaceId: string, from: string, kind: string) => `${spaceId} ${from} ${kind}`
  const asking = new Map<string, Promise<boolean>>()
  const ask = async (p: Page, kinds: string[], from: string): Promise<boolean> => {
    if (kinds.length === 0 || !p.placed || from === '' || from === 'null') return false
    if (!kinds.every(isPermission) || kinds.some((k) => answered(p.spaceId, from, k) === false)) return false
    const open = kinds.filter((k) => answered(p.spaceId, from, k) === undefined)
    if (open.length === 0) return true
    // When the same question overlaps, share the answer to the first one shown.
    const key = keyOf(p.spaceId, from, open.join('+'))
    let pending = asking.get(key)
    if (!pending) {
      pending = askOver(p, { kind: 'permission', from, what: open })
        .then(({ ok, always }) => {
          // Just closing it is not remembered, so it is asked again next time.
          if (ok || always) remember(p.spaceId, from, open, ok)
          return ok
        })
        .finally(() => asking.delete(key))
      asking.set(key, pending)
    }
    return pending
  }

  /** Even if allowed for the site, it cannot be used if macOS blocks this app. */
  const bySystem = async (kinds: string[]) => {
    for (const k of kinds) if (!(await state.opts.systemMedia.ask(k))) return false
    return true
  }
  const askMedia = async (p: Page, kinds: string[], from: string) => (await ask(p, kinds, from)) && bySystem(kinds)

  /** A request from a page an agent is using. Pauses the space and asks with an approval card. Unanswered ones are not remembered. */
  const askForAgent = async (p: Page, kinds: string[], from: string): Promise<boolean> => {
    const site = URL.parse(from)?.host
    if (!kinds.length || !site || !kinds.every((k) => AGENT_ASKS.has(k))) return false
    const known = kinds.map((k) => answered(p.spaceId, from, k))
    if (known.includes(false)) return false
    if (known.every(Boolean)) return true
    const ok = await state.events?.permission(p.id, site, kinds)
    if (ok !== undefined) remember(p.spaceId, from, kinds, ok)
    return ok === true
  }

  /** Opening other apps is remembered per app once the user chooses. Asked only after a user press, and only one at a time. */
  let askingApp = false
  const askApp = async (p: Page, from: string, target: string | undefined): Promise<boolean> => {
    const scheme = target && URL.parse(target)?.protocol
    console.error('[1420]', Date.now(), 'askApp', target, 'asking', askingApp, 'placed', p.placed, 'recent', recent(p), 'quiet', !!p.quiet)
    if (!scheme || askingApp || !p.placed || !recent(p)) return false
    const kind = `app:${scheme.slice(0, -1)}`
    if (answered(p.spaceId, from, kind)) return true
    askingApp = true
    try {
      const name = app.getApplicationNameForProtocol(target)
      const { ok, always } = await askOver(p, {
        kind: 'app',
        from,
        scheme: scheme.slice(0, -1),
        ...(name ? { app: name } : {}),
      })
      if (ok && always) remember(p.spaceId, from, [kind], true)
      return ok
    } finally {
      askingApp = false
    }
  }

  /** When a security key holds several accounts, lets the user choose. If none is chosen, cancels the request. */
  const askAccount = async (d: Electron.SelectWebauthnAccountDetails): Promise<string | null> => {
    if (d.accounts.length <= 1) return d.accounts[0]?.credentialId ?? null
    const p = host().pageOf((d.frame && webContents.fromFrame(d.frame)) ?? null)
    if (!p || !host().byUser(p) || !p.placed) return null
    const accounts = d.accounts.map((a, i) => {
      const user = a.name?.trim()
      const name = a.displayName?.trim() || user || `#${i + 1}`
      return { name, ...(user && user !== name ? { detail: user } : {}) }
    })
    const timer = setTimeout(() => dropAccounts(p), ACCOUNT_MS)
    try {
      const from = d.frame?.origin ?? ''
      const { ok, text } = await askOver(p, { kind: 'account', from, site: d.relyingPartyId, accounts })
      return (ok && text ? d.accounts[Number(text)]?.credentialId : undefined) ?? null
    } finally {
      clearTimeout(timer)
    }
  }
  const dropAccounts = (p: Page) => p.ask?.view.kind === 'account' && host().settle(p, { ok: false })

  return {
    origin,
    recent,
    seen,
    askOver,
    spaceAnswers,
    answered,
    ask,
    bySystem,
    askMedia,
    askForAgent,
    askApp,
    askAccount,
    dropAccounts,
  }
}
