import { DEFAULT_PROFILE } from '@pitter/protocol'
import { entriesOf, READ_STORAGE, readCookies, writeCookies, writeStorage } from '../browser-login.js'
import { createPasswords } from '../passwords/index.js'
import { createLoginStore, mergeStorage, type Login, type LoginStore } from '../login-store.js'
import {
  type Page,
  ME,
  DOCS,
  jarOf,
  AT,
  isMine,
  CLOSE_READ_MS,
  SAVE_READ_MS,
  type Opening,
  type HostState,
  type HostRuntime,
} from './contracts.js'

export function createLogins(state: HostState, host: () => HostRuntime) {
  /** One file per place my logins are kept. The default profile is 'me'. */
  const logins = new Map<string, LoginStore & { storage: Login['storage'] }>()
  const states = new Map<string, 'locked' | 'off'>()
  /** Records the localStorage of one of my tabs. If it does not answer in time, the earlier value is kept. */
  const note = async (p: Page, limitMs: number) => {
    const wc = p.view.webContents
    const from = wc.isDestroyed() || p.jar === DOCS ? '' : host().origin(wc.getURL())
    // Asked of a page that is loading, this waits until loading ends, and quitting the app then would never finish.
    if (!/^https?:/.test(from) || wc.isLoadingMainFrame()) return
    let limit: NodeJS.Timeout | undefined
    const raw: unknown = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(999, [{ code: READ_STORAGE }]).catch(() => undefined),
      new Promise((r) => (limit = setTimeout(() => r(undefined), limitMs))),
    ])
    clearTimeout(limit)
    // If it navigated while reading, the value belongs to another site.
    if (raw !== undefined && !wc.isDestroyed() && host().origin(wc.getURL()) === from)
      loginOf(p.jar).storage[from] = entriesOf(raw)
  }
  // A closing tab leaves pages before its bounded storage read finishes.
  const closing = new Map<Promise<void>, string>()
  const noteBeforeClose = async (p: Page, limitMs: number) => {
    const read = note(p, limitMs)
    closing.set(read, p.jar)
    try {
      await read
    } finally {
      closing.delete(read)
    }
  }
  /** Logins to save may have changed. Agent spaces and previews are not saved. */
  const touch = (p: Page) => {
    if (p.owner === 'user' && p.jar !== DOCS) loginOf(p.jar).touch()
  }
  const loginOf = (jar: string) => {
    const known = logins.get(jar)
    if (known) return known
    const ses = () => host().sessionOf(jar, 'user')
    const login = createLoginStore({
      file: loginFile(jar),
      cipher: state.opts.cipher,
      read: async () => {
        const reads = [...host().pages.values()].filter((p) => p.jar === jar).map((p) => note(p, SAVE_READ_MS))
        for (const [read, owner] of closing) if (owner === jar) reads.push(read)
        await Promise.all(reads)
        return { cookies: await readCookies(ses()), storage: made.storage }
      },
      restore: async (saved) => {
        made.storage = mergeStorage(saved.storage, made.storage)
        for (const o of Object.keys(saved.storage)) host().visited(jar).add(o)
        // If one was opened and used first, that one is newer.
        await Promise.all([writeCookies(ses(), saved.cookies, true), writeStorage(ses(), saved.storage, true)])
      },
      state: (s) => {
        if (s === 'ready') states.delete(jar)
        else states.set(jar, s)
        const all = [...states.values()]
        state.events?.login(all.includes('off') ? 'off' : (all[0] ?? 'ready'))
      },
    })
    const made = Object.assign(login, { storage: {} as Login['storage'] })
    logins.set(jar, made)
    return made
  }
  const fileOf = (base: string, jar: string) => (jar === ME ? base : `${base}-${jar.slice(ME.length + 1)}`)
  const loginFile = (jar: string) => fileOf(state.opts.loginFile, jar)
  const passwords = createPasswords({
    window: state.opts.window,
    ko: state.opts.ko,
    cipher: state.opts.cipher,
    file: (jar) => fileOf(state.opts.passwordFile, jar),
    prefsFile: `${state.opts.passwordFile}.json`,
    owner: state.opts.owner,
    // The id becomes a file name.
    jarOf: (profile) => (profile === DEFAULT_PROFILE ? ME : /^[\w-]+$/.test(profile) ? jarOf(profile) : undefined),
    offers: state.opts.passwordOffers,
    unfilled: state.opts.passwordUnfilled,
  })

  /** The profile that uses a cookie store. None for those connected to another device, previews, and agents. */
  const profileOf = (jar: string): string | undefined =>
    !isMine(jar) || jar.includes(AT) ? undefined : jar === ME ? DEFAULT_PROFILE : jar.slice(ME.length + 1)
  const jarBy = (profile: string) => jarOf(profile === DEFAULT_PROFILE ? undefined : profile)
  /**
   * Turning extensions on or off switches the session between disk and memory. Logins are moved and tabs are put to sleep.
   * The screen wakes the tab being viewed right away; the others come back with their history when viewed.
   */
  const move = async (profile: string, swap: () => Promise<void>): Promise<void> => {
    const jar = jarBy(profile)
    if (host().held.has(jar)) throw new Error('The previous one has not finished yet.')
    const waiting = new Map<string, Opening>()
    host().held.set(jar, waiting)
    const login = loginOf(jar)
    try {
      await login.ready()
      const old = host().sessionOf(jar, 'user')
      const all = [...host().pages.values()].filter((p) => p.jar === jar)
      await Promise.all(all.map((p) => note(p, CLOSE_READ_MS)))
      for (const p of all) if (host().pages.get(p.id) === p) host().sleep(p)
      const cookies = await readCookies(old)
      try {
        await swap()
      } finally {
        host().sessions.delete(jar)
        const now = host().sessionOf(jar, 'user')
        if (now !== old) {
          await Promise.all([writeCookies(now, cookies), writeStorage(now, login.storage)])
          await Promise.all([old.clearStorageData(), old.clearCache(), old.clearAuthCache()])
          login.touch()
        }
      }
    } finally {
      host().held.delete(jar)
      for (const o of waiting.values()) host().open(o)
    }
  }
  return { logins, states, note: noteBeforeClose, touch, loginOf, loginFile, passwords, profileOf, move }
}
