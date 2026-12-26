import type { BrowserReceipt } from '@pitter/protocol'
import type { Cdp } from '../cdp.js'
import { ActionError } from '../errors.js'
import { Frames } from '../frames.js'
import { guard, setGuard } from '../in-page.js'
import {
  parsePick,
  PICK_CALL,
  PICK_WATCH,
  PICK_WORLD,
  pickAnswer,
  RemoteInput,
  type Operator,
  type PageInput,
} from '../remote.js'
import {
  type Ref,
  type Run,
  type Dialog,
  type AttachOptions,
  CONTROL_MS,
  WORLD,
  NO_SHOT,
  SHOT_TRIES,
  sleep,
  Gone,
  DialogOpened,
  GONE,
} from './shared.js'

type PageEvent = {
  type: string
  message: unknown
  backendNodeId?: number
  mode: string
  name: string
  payload: unknown
  executionContextId: number
  data: unknown
  frameId: string
  navigationType: string
  frame: { id: string; parentId?: string; loaderId: string }
}
type Evaluation = {
  result: { objectId?: string; value?: unknown }
  exceptionDetails?: { exception?: { description?: string }; text?: string }
}
type Replies = {
  'Page.getNavigationHistory': { entries: { id: number }[]; currentIndex: number }
  'Page.navigate': { errorText?: string; loaderId?: string }
  'Page.captureScreenshot': { data: string }
  'Page.getLayoutMetrics': {
    cssLayoutViewport: { pageX: number; pageY: number; clientWidth: number; clientHeight: number }
    cssContentSize: { width: number; height: number }
  }
  'Page.createIsolatedWorld': { executionContextId: number }
  'Runtime.evaluate': Evaluation
  'Runtime.callFunctionOn': Evaluation
  'Runtime.getProperties': { result: { name: string; value?: { objectId?: string; description?: string } }[] }
  'DOM.describeNode': { node: { backendNodeId: number; nodeName: string } }
  'DOM.resolveNode': { object: { objectId: string } }
  'DOM.getNodeForLocation': { backendNodeId?: number; frameId?: string }
  'DOM.getBoxModel': { model: { border: number[]; content: [number, number, ...number[]] } }
  'DOM.getFrameOwner': { backendNodeId: number }
}
type Reply<M extends string> = M extends keyof Replies ? Replies[M] : unknown
export abstract class PageSession {
  protected readonly frames: Frames
  protected readonly refs = new Map<number, Ref>()
  protected readonly numbers = new Map<string, number>()
  protected readonly worlds = new Map<string, number>()
  protected readonly offs: (() => void)[]
  protected main = { loader: '', dom: true, loaded: true, going: false }
  protected mainFrame = ''
  protected dialog: (Dialog & { sessionId: string | undefined }) | undefined
  protected readonly waiting = new Set<(e: Error) => void>()
  protected started: Promise<void> | undefined
  protected chooser = false
  protected drag: unknown
  protected queue: Promise<unknown> = Promise.resolve()
  protected lastRef = 0
  protected who: Operator
  protected picking: { stop: AbortController; done: Promise<unknown> } | undefined
  /** The guard code and picker watch injected into each session. */
  protected readonly scripts = new Map<string | undefined, string>()
  protected readonly picks = new Map<string | undefined, string>()
  protected readonly remote: RemoteInput

  protected constructor(
    protected readonly cdp: Cdp,
    protected readonly opts: AttachOptions,
  ) {
    this.who = opts.who ?? 'agent'
    this.remote = new RemoteInput(cdp)
    this.frames = new Frames(cdp, (s, open) => this.prepare(s, open))
    this.offs = [cdp.on((method, p, sessionId) => this.onEvent(method, p, sessionId)), () => this.frames.dispose()]
  }

  /** It may not finish until a dialog is answered, so the first action is what waits for attaching. Tries again if it fails. */
  protected begin(): Promise<void> {
    this.started ??= (async () => {
      await this.frames.start()
      const [top] = await this.frames.list(undefined)
      this.mainFrame = top!.id
      this.main.loader = top!.loaderId
      // A new window is attached to a document that is already open.
      await this.cdp.send('Runtime.evaluate', { expression: guard(this.who !== 'user') })
    })().catch((e: unknown) => {
      this.started = undefined
      throw e
    })
    return this.started
  }

  /** The dialog waiting for an answer. */
  get waitingDialog(): Dialog | undefined {
    return this.dialog
  }

  dispose(): void {
    this.picking?.stop.abort()
    for (const off of this.offs) off()
    this.interrupt(new ActionError('page_closed', 'The page was closed.'))
  }

  /**
   * Changes who is in control. While control is on the Mac, dropdowns, file pickers and dialogs open as in a normal browser.
   * For a remote, they do not open on the Mac and that screen is asked. When control returns, the page has changed, so all old refs are dropped.
   */
  async control(who: Operator): Promise<void> {
    if (this.who === 'remote') this.remote.release()
    this.picking?.stop.abort()
    this.who = who
    this.refs.clear()
    this.numbers.clear()
    if (who !== 'agent') this.ask()
    const change = async () => {
      await this.begin()
      await Promise.all(
        this.frames.sessions().map((s) =>
          this.protect(s, true).catch((e: unknown) => {
            // Skip iframes that disappeared during the change.
            if (s === undefined) throw e
          }),
        ),
      )
    }
    const work = change()
    work.catch(() => {})
    await Promise.race([work, sleep(CONTROL_MS)])
  }

  /** Input from a remote screen. Listens only while the remote is in control. */
  input(m: PageInput): void {
    if (this.who === 'remote') this.remote.send(m)
  }

  protected async prepare(sessionId: string | undefined, open: boolean): Promise<void> {
    const send = (m: string) => this.cdp.send(m, {}, sessionId)
    await Promise.all([send('Page.enable'), send('DOM.enable'), this.protect(sessionId, open && this.who === 'remote')])
  }

  /** Turns the guard on or off to match who is in control. With open, also applies to documents that are already open. */
  protected async protect(sessionId: string | undefined, open: boolean): Promise<void> {
    const on = this.who !== 'user'
    const remote = this.who === 'remote'
    const send = (m: string, p: object = {}) => this.cdp.send(m, p, sessionId)
    const old = this.scripts.get(sessionId)
    const pick = this.picks.get(sessionId)
    this.picks.delete(sessionId)
    // Runtime must be enabled for the name to reach worlds created later.
    if (remote) {
      await send('Runtime.enable')
      await send('Runtime.addBinding', { name: PICK_CALL, executionContextName: PICK_WORLD })
    } else if (pick !== undefined) await send('Runtime.disable')
    await Promise.all([
      send('Page.setInterceptFileChooserDialog', { enabled: on }),
      send('Emulation.setFocusEmulationEnabled', { enabled: on }),
      send('Page.addScriptToEvaluateOnNewDocument', { source: guard(on) }).then(({ identifier }) =>
        this.scripts.set(sessionId, identifier),
      ),
      old === undefined ? undefined : send('Page.removeScriptToEvaluateOnNewDocument', { identifier: old }),
      pick === undefined ? undefined : send('Page.removeScriptToEvaluateOnNewDocument', { identifier: pick }),
      remote
        ? send('Page.addScriptToEvaluateOnNewDocument', { source: PICK_WATCH, worldName: PICK_WORLD }).then(
            ({ identifier }) => this.picks.set(sessionId, identifier),
          )
        : undefined,
    ])
    if (!open) return
    for (const f of await this.frames.list(sessionId)) {
      const evaluate = async (worldName: string, expression: string) => {
        const { executionContextId: contextId } = await send('Page.createIsolatedWorld', { frameId: f.id, worldName })
        await send('Runtime.evaluate', { expression, contextId })
      }
      await evaluate(WORLD, setGuard(on))
      if (remote) await evaluate(PICK_WORLD, PICK_WATCH)
    }
  }

  /** Asks the user about the open dialog and answers it. */
  protected ask(): void {
    const d = this.dialog
    if (!d) return
    void (this.opts.onDialog?.({ type: d.type, message: d.message }) ?? Promise.resolve(false))
      .catch(() => false)
      .then(async (accept) => {
        // If the dialog was closed while asking, there is nothing to do.
        if (accept === undefined || this.dialog !== d) return
        this.dialog = undefined
        await this.cdp.send('Page.handleJavaScriptDialog', { accept }, d.sessionId)
      })
      .catch(() => {})
  }

  /** Lets the remote screen choose, and puts the chosen value into the document that was tapped. */
  protected pick(payload: string, contextId: number, sessionId: string | undefined): void {
    const p = parsePick(payload)
    if (!p) return
    void (this.opts.onPick?.(p) ?? Promise.resolve(undefined))
      .then(async (value) => {
        if (value === undefined || this.who !== 'remote') return
        await this.cdp.send('Runtime.evaluate', { expression: pickAnswer(value), contextId }, sessionId)
      })
      .catch(() => {})
  }

  /** Puts the files chosen on the remote screen into the file field that was tapped. */
  protected give(node: number | undefined, multiple: boolean, sessionId: string | undefined): void {
    void (this.opts.onFile?.(node === undefined ? {} : { multiple }) ?? Promise.resolve(undefined))
      .then(async (files) => {
        if (!files?.length || node === undefined || this.who !== 'remote') return
        await this.cdp.send('DOM.setFileInputFiles', { files, backendNodeId: node }, sessionId)
      })
      .catch(() => {})
  }

  protected onEvent(method: string, p: PageEvent, sessionId: string | undefined): void {
    const top = sessionId === undefined
    switch (method) {
      case 'Page.javascriptDialogOpening':
        this.dialog = { type: p.type, message: String(p.message).slice(0, 500), sessionId }
        if (this.who !== 'agent') this.ask()
        return this.interrupt(new DialogOpened())
      case 'Page.javascriptDialogClosed':
        this.dialog = undefined
        return
      case 'Page.fileChooserOpened':
        this.chooser = true
        if (this.who === 'remote') this.give(p.backendNodeId, p.mode === 'selectMultiple', sessionId)
        return
      case 'Runtime.bindingCalled':
        if (this.who === 'remote' && p.name === PICK_CALL) this.pick(String(p.payload), p.executionContextId, sessionId)
        return
      case 'Input.dragIntercepted':
        this.drag = p.data
        return
      default:
        this.navigation(method, p, top)
    }
  }
  private navigation(method: string, p: PageEvent, top: boolean): void {
    switch (method) {
      case 'Page.frameStartedNavigating':
        if (top && p.frameId === this.mainFrame && !/sameDocument/i.test(String(p.navigationType)))
          this.main.going = true
        return
      case 'Page.frameNavigated':
        this.worlds.delete(p.frame.id)
        if (top && !p.frame.parentId) {
          this.mainFrame = p.frame.id
          this.main = { loader: p.frame.loaderId, dom: false, loaded: false, going: false }
        }
        return
      case 'Page.domContentEventFired':
        if (top) this.main.dom = true
        return
      case 'Page.loadEventFired':
        if (top) this.main.dom = this.main.loaded = true
        return
      case 'Page.frameStoppedLoading':
        // Navigations that turned into downloads or failed also end here.
        if (top && p.frameId === this.mainFrame) this.main = { ...this.main, dom: true, loaded: true, going: false }
        return
    }
  }

  protected interrupt(e: Error): void {
    for (const reject of this.waiting) reject(e)
  }

  /** Stops waiting when a dialog opens, the run ends or time runs out. */
  protected async race<T>(run: Run, work: Promise<T>): Promise<T> {
    work.catch(() => {})
    this.check(run)
    let reject!: (e: Error) => void
    const stop = new Promise<never>((_r, j) => (reject = j))
    const timer = setTimeout(
      () => reject(new ActionError('timeout', 'It did not finish in time.')),
      run.deadline - Date.now(),
    )
    const ended = () => reject(this.ended(run))
    run.signal.addEventListener('abort', ended)
    this.waiting.add(reject)
    try {
      return await Promise.race([work, stop])
    } finally {
      clearTimeout(timer)
      run.signal.removeEventListener('abort', ended)
      this.waiting.delete(reject)
    }
  }

  protected ended(run: Run): ActionError {
    const why: unknown = run.signal.reason
    return why instanceof ActionError
      ? why
      : new ActionError('run_ended', 'The run ended, so the remaining actions were not done.')
  }

  protected check(run: Run): void {
    if (run.signal.aborted) throw this.ended(run)
    if (Date.now() >= run.deadline) throw new ActionError('timeout', 'It did not finish in time.')
  }

  protected async call<M extends string>(
    run: Run,
    method: M,
    params: object = {},
    sessionId?: string,
  ): Promise<Reply<M>> {
    // After a stop, do not even send.
    this.check(run)
    try {
      return await this.race(run, this.cdp.send(method, params, sessionId))
    } catch (e) {
      if (!(e instanceof ActionError) && !(e instanceof DialogOpened) && GONE.test((e as Error).message))
        throw new Gone((e as Error).message)
      throw e
    }
  }

  protected async pause(run: Run, ms: number): Promise<void> {
    await this.race(run, sleep(ms))
  }

  protected async answer(run: Run, a: { accept: boolean; text?: string | undefined }): Promise<BrowserReceipt> {
    const d = this.dialog
    if (!d) throw new ActionError('not_found', 'No dialog is open.')
    this.dialog = undefined
    await this.call(
      run,
      'Page.handleJavaScriptDialog',
      { accept: a.accept, ...(a.text === undefined ? {} : { promptText: a.text }) },
      d.sessionId,
    )
    try {
      await this.settle(run)
    } catch (e) {
      if (!(e instanceof DialogOpened)) throw e
    }
    const next = this.dialog as { type: string; message: string } | undefined
    return next ? { dialog: { type: next.type, message: next.message } } : {}
  }

  protected async goto(run: Run, url: string): Promise<void> {
    this.main = { ...this.main, loaded: false, dom: false, going: true }
    const r = await this.call(run, 'Page.navigate', { url })
    if (r.errorText === 'net::ERR_ABORTED') {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      run.notes.push('It did not navigate. The address downloads a file, or the navigation was canceled.')
      return
    }
    if (r.errorText) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      throw new ActionError('navigation_failed', `Could not open it: ${r.errorText}`)
    }
    // A move within the same document (#) has no load.
    if (!r.loaderId) {
      this.main = { ...this.main, loaded: true, dom: true, going: false }
      return
    }
    await this.loaded(run)
  }

  /** Waits until everything is loaded. If the screen is ready, slow images do not make it fail. */
  protected async loaded(run: Run): Promise<void> {
    while (this.main.going || !this.main.loaded) {
      if (Date.now() > run.deadline - 100) {
        if (!this.main.dom || this.main.going) throw new ActionError('timeout', 'The page did not open in time.')
        run.notes.push('The page has not fully loaded yet.')
        return
      }
      await this.pause(run, 50)
    }
    await this.paint(run)
  }

  /** Input before the first paint is lost, so make it paint once. */
  protected async paint(run: Run): Promise<void> {
    await this.capture(run, { format: 'jpeg', quality: 1 }).catch((e: Error) => {
      // Even if the capture never succeeds, the page is already open.
      if (!NO_SHOT.test(e.message)) throw e
    })
  }

  /** When several pages open at once, captures may fail for a moment. Try again a little later. */
  protected async capture(run: Run, params: object): Promise<string> {
    for (let left = SHOT_TRIES - 1; ; left--) {
      try {
        return (await this.call(run, 'Page.captureScreenshot', params)).data
      } catch (e) {
        if (left <= 0 || !NO_SHOT.test((e as Error).message)) throw e
        await this.pause(run, 100)
      }
    }
  }

  /** If the action started a navigation, waits until the new document can be read. */
  protected async settle(run: Run): Promise<void> {
    const loader = this.main.loader
    // Even if the action used up almost all of its time, the navigation gets its own wait.
    const wait: Run = { ...run, deadline: Math.max(run.deadline, Date.now() + 2000) }
    await this.pause(wait, 60)
    while (this.main.going || !this.main.dom) {
      if (Date.now() > wait.deadline - 100) {
        run.notes.push('The navigation has not finished yet.')
        return
      }
      await this.pause(wait, 50)
    }
    if (this.main.loader !== loader) await this.paint(wait)
  }

  protected async until(run: Run, message: string, ok: () => Promise<boolean>): Promise<void> {
    for (;;) {
      try {
        if (await ok()) return
      } catch (e) {
        if (!(e instanceof Gone) && !(e instanceof ActionError && e.code === 'timeout')) throw e
      }
      if (Date.now() > run.deadline - 150)
        throw new ActionError('timeout', `${message}. Look at the current screen with snapshot.`)
      await this.pause(run, 150)
    }
  }
}
