import { ActionError, PageDriver, type ActionResult, type AttachOptions, type Cdp } from '@pitter/browser'
import {
  type BrowserActivity,
  type BrowserPage,
  type BrowserPageAction,
  type BrowserPrompt,
  type BrowserReceipt,
  type BrowserScreenInput,
  type CliBrowserAct,
} from '@pitter/protocol'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

import { readArticle, type ArticleReader } from './browser-read.js'
import { BrowserMemory } from './browser-memory.js'
import type { Driver, Space } from './browser-agent-model.js'
/** Asks the remote screen for files and gives the paths where the chosen files were placed on this computer. */
export type AskFile = (pageId: string, f: { multiple?: boolean }) => Promise<string[] | undefined>
export type Answer = Extract<BrowserScreenInput, { type: 'answer' }>['value']
/** Picks only answers meant for dropdowns and dates. */
export const pickedOf = (v: Answer | undefined) =>
  typeof v === 'boolean' || (Array.isArray(v) && typeof v[0] === 'string')
    ? undefined
    : (v as string | number[] | undefined)
export type Prompt<T = BrowserPrompt> = T extends BrowserPrompt ? Omit<T, 'id'> : never
const LOG_MAX = 500
/** Limit for waiting on a page that does not respond. */
const CONTROL_MS = 3000
/** What to write in the result when an unloaded page was opened again. */
const REOPENED =
  'The page was unloaded while idle and has been opened again. What was being typed is gone and the element numbers changed. Read it again with snapshot.'

const PASSKEY = (from: string) =>
  `${from} is waiting for a passkey or security key. You cannot do this for the user. Ask the user with handoff, or cancel with dismissDialog().`

export class BrowserActions {
  private readonly drivers = new Map<string, Promise<Driver>>()
  private readonly attach: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
  constructor(
    private opts: {
      browser: BrowserService
      article?: ArticleReader
      attach?: (cdp: Cdp, opts: AttachOptions) => Promise<Driver>
    },
    private spaces: ReadonlyMap<string, Space>,
    private memory: BrowserMemory,
    private now: () => number,
    private screen: {
      prompt: (pageId: string, p: Prompt) => Promise<Answer | undefined>
      file: AskFile
      aim: (pageId: string, p: { x: number; y: number; press: boolean }) => Promise<void> | undefined
    },
  ) {
    this.attach = opts.attach ?? ((cdp, o) => PageDriver.attach(cdp, o))
  }
  attached(pageId: string) {
    return this.drivers.get(pageId)
  }
  close() {
    for (const id of this.drivers.keys()) this.drop(id)
  }
  /** Hands all open pages to the user, or takes them back. */
  async control(s: Space): Promise<void> {
    const who = s.operator
    const all = this.opts.browser.pagesOf(s.id).map((p) =>
      // A page attached late is fitted only to whoever is in control at that time.
      this.driver(p.id).then((d) => (s.operator === who ? d.control(who) : undefined)),
    )
    // Keep a page that closed or hung meanwhile from holding on to control.
    let limit: NodeJS.Timeout | undefined
    await Promise.race([Promise.allSettled(all), new Promise((r) => (limit = setTimeout(r, CONTROL_MS)))])
    clearTimeout(limit)
  }

  private async read(
    s: Space,
    url: string,
    max: number,
    signal: AbortSignal,
  ): Promise<{ receipt: BrowserReceipt; page?: string }> {
    const value = await readArticle(this.opts.article, url, signal, max)
    if (value) return { receipt: { value } }
    const { id } = this.opts.browser.openPage(s.id, url)
    try {
      await this.drive(s, id, { do: 'goto', url }, signal)
      signal.throwIfAborted()
      const result = await this.drive(s, id, { do: 'snapshot', full: true, max }, signal)
      signal.throwIfAborted()
      return {
        receipt: {
          ...result.receipt,
          notes: ['Read with Chromium because the public document had no usable article text.'],
        },
      }
    } finally {
      if (this.find(s, id) && s.state === 'agent' && s.operator === 'agent') {
        this.drop(id)
        this.opts.browser.closeAgentPage(s.id, id)
      }
    }
  }

  async perform(s: Space, input: CliBrowserAct, signal: AbortSignal) {
    if ('read' in input) {
      const url = this.opts.browser.checkAddress(input.read)
      return this.memory.research(() => this.read(s, url, input.max ?? 12000, signal))
    }
    if ('close' in input) {
      const { id } = this.page(s, input.close)
      this.drop(id)
      this.opts.browser.closeAgentPage(s.id, id)
      this.record(s, 'close', id)
      return { receipt: {} }
    }
    if ('open' in input) {
      const url = this.opts.browser.checkAddress(input.open)
      const { id } = this.opts.browser.openPage(s.id, url)
      try {
        const r = await this.drive(s, id, { do: 'goto', url, timeout: input.timeout }, signal)
        return { page: short(id), receipt: r.receipt }
      } catch (e) {
        // Keep pages that failed to open from using up the limit. If it stopped because control changed hands, it is a page the user will see.
        const handed = signal.reason instanceof ActionError
        if (!handed && this.spaces.get(s.id) === s && this.find(s, id)) {
          this.drop(id)
          this.opts.browser.closeAgentPage(s.id, id)
        }
        throw e
      }
    }
    const action: BrowserPageAction =
      input.action.do === 'goto'
        ? { ...input.action, url: this.opts.browser.checkAddress(input.action.url) }
        : input.action
    const page = this.page(s, input.page)
    // In Chrome a passkey request would have opened a window. The agent can only cancel it.
    if (action.do === 'dialog' && !action.accept && !(await this.dialogOf(page.id)))
      if (this.opts.browser.cancelPasskey(s.id, page.id)) return { receipt: {} }
    const notes: string[] = []
    if (page.sleeping) {
      this.opts.browser.wakePage(s.id, page.id)
      if (action.do !== 'goto' && page.url !== 'about:blank')
        await this.drive(s, page.id, { do: 'goto', url: page.url }, signal)
      notes.push(REOPENED)
    }
    const r = await this.drive(s, page.id, action, signal)
    const asked = this.find(s, page.id)?.passkey
    if (asked) notes.push(PASSKEY(asked.from))
    const all = [...notes, ...(r.receipt.notes ?? [])]
    return { receipt: { ...r.receipt, ...(all.length ? { notes: all } : {}) } }
  }

  private async drive(s: Space, pageId: string, action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    try {
      const driver = await this.driver(pageId)
      if (signal.aborted)
        throw signal.reason instanceof ActionError
          ? signal.reason
          : new ActionError('run_ended', 'The run ended, so the remaining actions were not done.')
      const r = await driver.run(action, signal)
      if (this.find(s, pageId)) this.memory.touch(pageId, action.do)
      this.record(s, action.do, pageId, r.point ? { point: r.point } : {})
      return r
    } catch (cause) {
      const stuck =
        cause instanceof ActionError && cause.code === 'timeout' ? await this.dialogElsewhere(s, pageId) : undefined
      const e = stuck ?? cause
      const error = e instanceof ActionError || e instanceof BrowserError ? e.code : 'internal'
      this.record(s, action.do, pageId, { error })
      throw e
    }
  }

  private async dialogOf(pageId: string) {
    return (await this.drivers.get(pageId)?.catch(() => undefined))?.waitingDialog
  }

  /** A dialog in a new window also stops the page that opened it. Tells where to answer. */
  private async dialogElsewhere(s: Space, pageId: string): Promise<ActionError | undefined> {
    for (const { id } of this.opts.browser.pagesOf(s.id)) {
      if (id === pageId) continue
      const d = await this.dialogOf(id)
      if (d)
        return new ActionError(
          'dialog_open',
          `${short(id)} has an open ${d.type} dialog, so this page stopped too: ${JSON.stringify(d.message)}. Answer with acceptDialog() or dismissDialog() of space.page('${short(id)}').`,
        )
    }
    return undefined
  }

  driver(pageId: string): Promise<Driver> {
    let d = this.drivers.get(pageId)
    if (!d) {
      const s = this.spaceOf(pageId)
      d = this.opts.browser.cdp(pageId).then((cdp) =>
        this.attach(cdp, {
          who: s?.operator ?? 'agent',
          onDialog: async (x) => {
            if (s?.operator !== 'remote') return this.opts.browser.message(pageId, x)
            const ok = await this.screen.prompt(pageId, { kind: 'dialog', dialog: x.type, message: x.message })
            // Dialogs that take text (prompt) are not accepted.
            return ok === undefined ? undefined : ok !== false && x.type !== 'prompt'
          },
          onPick: async (pick) => {
            const v = await this.screen.prompt(pageId, pick)
            return pickedOf(v)
          },
          onFile: (f) => this.screen.file(pageId, f),
          onAim: (p) => this.screen.aim(pageId, p),
        }),
      )
      this.drivers.set(pageId, d)
      // If it could not attach, try again on the next action.
      d.catch(() => this.drivers.get(pageId) === d && this.drivers.delete(pageId))
    }
    return d
  }

  drop(pageId: string): void {
    const d = this.drivers.get(pageId)
    this.memory.forget(pageId)
    this.drivers.delete(pageId)
    void d?.then(
      (x) => x.dispose(),
      () => {},
    )
  }

  private record(s: Space, what: string, pageId: string, more: Pick<BrowserActivity, 'point' | 'error'> = {}): void {
    const site = URL.parse(this.find(s, pageId)?.url ?? '')?.host
    s.log.push({ at: this.now(), do: what, pageId, ...(site ? { site } : {}), ...more })
    if (s.log.length > LOG_MAX) s.log.shift()
    this.opts.browser.refresh()
  }

  find(s: Space, pageId: string): BrowserPage | undefined {
    return this.spaces.get(s.id) === s ? this.opts.browser.pagesOf(s.id).find((p) => p.id === pageId) : undefined
  }

  page(s: Space, name: string): BrowserPage {
    const page = this.find(s, `${s.id}-${name}`)
    if (!page) throw new BrowserError('page_closed', `This page is closed or does not exist: ${name}`)
    return page
  }

  spaceOf(pageId: string): Space | undefined {
    return [...this.spaces.values()].find((s) => pageId.startsWith(`${s.id}-`))
  }
}
/** `sp_x-p1` → `p1`. The space id contains `-` too. */
export const short = (pageId: string) => pageId.slice(pageId.lastIndexOf('-p') + 1)
