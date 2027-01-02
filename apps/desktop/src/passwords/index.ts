import { randomUUID } from 'node:crypto'
import { clipboard, type BrowserWindow, type WebContents } from 'electron'
import { PasswordAct, type PasswordOffer, type PasswordRow, type PasswordReply } from '@pitter/protocol'
import type { Cipher } from '../login-store.js'
import { writeJsonAtomic } from '../atomic-json.js'
import { parseCsv } from './csv.js'
import { createList, type ListGroup } from './list.js'
import { PASSWORD_SAYS, PASSWORD_WATCH, PASSWORD_FILL, readSays, type Box, type Focus } from './messages.js'
import { loadPasswordPrefs } from './prefs.js'
import { LoginTracker, type Worked } from './tracker.js'
import type { Owner } from './owner.js'
import { Vault, VaultError, decideSave, webOrigin, isElsewhere } from './vault.js'

export type PasswordPage = { id: string; jar: string; away: boolean; wc: WebContents; placed(): boolean; bounds(): Box }
type Options = {
  window(): BrowserWindow | undefined
  ko(): boolean
  cipher: Cipher | undefined
  file(jar: string): string
  prefsFile: string
  owner: Owner
  jarOf(profile: string): string | undefined
  offers(items: PasswordOffer[]): void
  unfilled(pageId: string): void
}
type Proposal = {
  info: PasswordOffer
  store: Vault
  secret: string
  replace: string | undefined
  expiry: NodeJS.Timeout
}

function picker(
  page: PasswordPage,
  o: Options,
  store: Vault,
  origin: () => string | undefined,
  verify: () => Promise<boolean>,
) {
  const list = createList()
  const wc = page.wc
  let sequence = 0,
    ignoreUntil = 0
  let pending: string | undefined
  let blur: NodeJS.Timeout | undefined
  function hide() {
    clearTimeout(blur)
    sequence++
    list.hide()
  }
  function leave() {
    clearTimeout(blur)
    blur = setTimeout(() => {
      if (!list.focused) hide()
    }, 120)
  }
  function choices(exact: ReturnType<Vault['match']>['exact'], near: ReturnType<Vault['match']>['near']) {
    const groups: ListGroup[] = []
    const name = (username: string) => username || (o.ko() ? '아이디 없음' : 'No username')
    if (exact.length)
      groups.push({
        title: o.ko() ? '저장된 로그인' : 'Saved logins',
        rows: exact.map((e) => ({ id: e.id, name: name(e.username) })),
      })
    if (near.length)
      groups.push({
        title: o.ko() ? '관련 사이트' : 'Related sites',
        rows: near.map((e) => ({ id: e.id, name: name(e.username), host: new URL(e.origin).host })),
      })
    return groups
  }
  function anchor(focus: Focus) {
    const bounds = page.bounds()
    const scale = bounds.width / focus.viewport
    const { x, y, width, height } = focus.box
    if (width <= 0 || height <= 0 || !Number.isFinite(scale) || scale <= 0 || x >= focus.viewport || x + width <= 0)
      return
    const field = { x: bounds.x + x * scale, y: bounds.y + y * scale, width: width * scale, height: height * scale }
    if (!Object.values(field).every(Number.isFinite)) return
    return { bounds, field }
  }
  async function show(focus: Focus) {
    if (Date.now() < ignoreUntil || focus.viewport <= 0 || !page.placed()) return
    const site = origin(),
      win = o.window()
    if (!site || !win || win.isDestroyed()) return
    hide()
    const ticket = sequence
    const frame = wc.mainFrame
    const valid = () =>
      sequence === ticket &&
      !wc.isDestroyed() &&
      wc.mainFrame === frame &&
      origin() === site &&
      page.placed() &&
      o.window() === win &&
      !win.isDestroyed()
    await store.ready()
    if (!valid()) return
    const position = anchor(focus)
    if (!position) return
    const { bounds, field } = position
    const { exact, near } = store.match(site)
    const groups = choices(exact, near)
    if (!groups.length) return
    const id = await list.pick(win, bounds, field, groups)
    if (!id || !valid() || !groups.some((g) => g.rows.some((r) => r.id === id))) return
    clearTimeout(blur)
    if (!(await verify()) || !valid()) return
    const entry = store.find(id)
    if (
      !entry ||
      ![...exact, ...near].some(
        (e) => e.id === entry.id && e.username === entry.username && e.password === entry.password,
      )
    )
      return
    ignoreUntil = Date.now() + 400
    wc.focus()
    if (!valid()) return
    pending = randomUUID()
    frame.send(PASSWORD_FILL, { id: pending, field: focus.field, username: entry.username, password: entry.password })
  }
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !list.open) return
    if (input.key === 'Escape') {
      hide()
      e.preventDefault()
    }
    if (['ArrowDown', 'ArrowUp'].includes(input.key)) {
      list.enter()
      e.preventDefault()
    }
  })
  return {
    show,
    hide,
    leave,
    reset() {
      pending = undefined
      hide()
    },
    ack(id: string, ok: boolean) {
      if (id !== pending) return
      pending = undefined
      if (!ok) o.unfilled(page.id)
    },
  }
}

async function forgetCopied(password: string) {
  try {
    if ((await clipboard.readText()) === password) await clipboard.clear()
  } catch {
    // Another app can hold the clipboard. Clearing it is best effort.
  }
}

export function createPasswords(o: Options) {
  const stores = new Map<string, Vault>()
  let prefs = loadPasswordPrefs(o.prefsFile, o.ko)
  const prompts = new Map<string, Proposal>()
  const offers = () => Array.from(prompts.values(), (p) => ({ ...p.info }))
  function consume(id: string) {
    const item = prompts.get(id)
    if (item) {
      clearTimeout(item.expiry)
      prompts.delete(id)
      o.offers(offers())
    }
    return item
  }
  function clear(test: (p: Proposal) => boolean) {
    for (const [id, item] of prompts) if (test(item)) consume(id)
  }
  function vault(jar: string) {
    const known = stores.get(jar)
    if (known) return known
    const store = new Vault(o.file(jar), o.cipher)
    stores.set(jar, store)
    void store.ready()
    return store
  }
  function propose(page: PasswordPage, store: Vault, { origin, typed, username }: Worked) {
    const password = typed.newPassword || typed.password
    if (!password || !prefs.offer || store.state !== 'ready' || store.isNever(origin) || page.wc.isDestroyed()) return
    const choice = decideSave(store.match(origin).exact, { username, password, kind: typed.kind })
    if (choice.to === 'none') {
      if (choice.used) void store.used(choice.used).catch(() => {})
      return
    }
    clear((item) => item.info.pageId === page.id)
    const id = randomUUID()
    const info = { id, pageId: page.id, origin, username: choice.username, mode: choice.to }
    prompts.set(id, {
      info,
      store,
      secret: password,
      replace: choice.to === 'update' ? choice.id : undefined,
      expiry: setTimeout(() => consume(id), 300000),
    })
    o.offers(offers())
  }
  const verify = (always = false) =>
    o.owner.confirm(o.ko() ? '저장된 비밀번호를 사용하려면 본인 확인이 필요합니다.' : 'access saved passwords', always)
  function attach(page: PasswordPage) {
    const wc = page.wc
    const store = vault(page.jar)
    const origin = () => {
      if (wc.isDestroyed()) return
      const from = wc.mainFrame.origin
      if (webOrigin(from) === from && !isElsewhere(page.away, from)) return from
    }
    const progress = new LoginTracker((w) => propose(page, store, w))
    const menu = picker(page, o, store, origin, async () => !prefs.confirmFill || verify(true))
    wc.ipc.on(PASSWORD_SAYS, ({ senderFrame }, raw: unknown) => {
      if (wc.isDestroyed() || senderFrame !== wc.mainFrame) return
      const site = origin()
      const message = readSays(raw)
      if (!site || !message) return
      switch (message.say) {
        case 'typed':
          progress.type(site, message.typed)
          break
        case 'submitted':
          progress.submit(site, message.typed)
          break
        case 'gone':
          progress.gone(message.form)
          break
        case 'forms':
          progress.see(message.forms)
          break
        case 'focus':
          void menu.show(message.focus).catch(() => menu.hide())
          break
        case 'blur':
          if (message.left) menu.leave()
          else menu.hide()
          break
        case 'filled':
          menu.ack(message.id, message.ok)
          break
      }
    })
    wc.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) {
        menu.reset()
        progress.leave(!!event.initiator)
      }
    })
    wc.on('did-navigate', (_, url, status) => {
      if (!webOrigin(url) || isElsewhere(page.away, url)) progress.reset()
      else progress.arrive(status)
    })
    wc.on('did-fail-load', (_e, _code, _desc, _url, main) => {
      if (main) progress.reset()
    })
    wc.on('dom-ready', () => {
      if (!origin()) return
      progress.ready()
      wc.mainFrame.send(PASSWORD_WATCH, { forms: progress.waiting })
    })
    const dispose = () => {
      progress.reset()
      menu.reset()
      clear((p) => p.info.pageId === page.id)
    }
    wc.on('destroyed', dispose)
    wc.on('render-process-gone', dispose)
    return { hide: menu.hide }
  }
  async function answer(a: Extract<PasswordAct, { do: 'answer' }>) {
    const pending = consume(a.id)
    if (!pending) throw new VaultError('gone')
    const { store, replace, info, secret } = pending
    if (a.to === 'dismiss') return
    if (a.to === 'never') return store.never(info.origin, true)
    const username = a.username.trim()
    if (replace && username === info.username) return store.edit(replace, { password: secret })
    return store.add({ origin: info.origin, username, password: secret })
  }
  async function disclose(store: Vault, a: Extract<PasswordAct, { do: 'show' | 'copy' }>): Promise<PasswordReply> {
    if (!(await verify())) throw new VaultError('denied')
    const item = store.find(a.id)
    if (!item) throw new VaultError('gone')
    if (a.do === 'show') return { password: item.password, note: item.note ?? '' }
    await clipboard.writeText(item.password)
    setTimeout(() => forgetCopied(item.password), 60000)
    return {}
  }
  async function manage(a: Extract<PasswordAct, { profile: string }>): Promise<PasswordReply> {
    const jar = o.jarOf(a.profile)
    if (!jar) throw new VaultError('unavailable')
    const store = vault(jar)
    await store.ready()
    switch (a.do) {
      case 'list':
        return { ...store.list(), state: store.state, prefs: { ...prefs }, check: await o.owner.check() }
      case 'show':
      case 'copy': {
        return disclose(store, a)
      }
      case 'add': {
        const site = a.site.trim()
        const origin = webOrigin(/^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : 'https://' + site)
        if (!origin) throw new VaultError('bad_site')
        await store.add({ origin, username: a.username, password: a.password, note: a.note })
        break
      }
      case 'edit':
      case 'remove':
      case 'startOver':
      case 'removeAll':
        if (!(await verify(a.do === 'removeAll' || a.do === 'startOver'))) throw new VaultError('denied')
        if (a.do === 'edit') await store.edit(a.id, a)
        if (a.do === 'remove') await store.remove(a.id)
        if (a.do === 'startOver') store.startOver()
        if (a.do === 'removeAll') await store.removeAll()
        clear((p) => p.store === store)
        break
      case 'askAgain':
        await store.never(a.origin, false)
        break
      case 'csv': {
        const csv = parseCsv(a.text)
        const result = await store.merge(csv.rows)
        return { ...result, invalid: result.invalid + csv.invalid }
      }
    }
    return {}
  }
  async function act(input: unknown): Promise<PasswordReply> {
    try {
      const a = PasswordAct.parse(input)
      switch (a.do) {
        case 'offers':
          return offers()
        case 'answer':
          await answer(a)
          return {}
        case 'prefs': {
          if (prefs.confirmFill && a.confirmFill === false && !(await verify(true))) throw new VaultError('denied')
          const updated = { offer: a.offer ?? prefs.offer, confirmFill: a.confirmFill ?? prefs.confirmFill }
          writeJsonAtomic(o.prefsFile, updated)
          prefs = updated
          if (!prefs.offer) clear(() => true)
          return {}
        }
        default:
          return await manage(a)
      }
    } catch (error) {
      return { failed: error instanceof VaultError ? error.why : 'unavailable' }
    }
  }
  return {
    act,
    attach,
    async merge(rows: PasswordRow[], jar: string) {
      return vault(jar)
        .merge(rows)
        .catch(() => undefined)
    },
    drop(jar: string) {
      const store = vault(jar)
      clear((p) => p.store === store)
      store.drop()
      stores.delete(jar)
    },
  }
}
export type Passwords = ReturnType<typeof createPasswords>
