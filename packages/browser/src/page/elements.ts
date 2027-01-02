import type { BrowserPageAction } from '@pitter/protocol'
import { ActionError } from '../errors.js'
import { type FrameRef, type Page } from '../frames.js'
import { CHECK_FILL, IS_FILE, PREPARE_FILL, PROBE, QUERY } from '../in-page.js'
import { parseKeys } from '../keys.js'
import { parseTarget, type Target } from '../target.js'
import { describe, findRole, findText, render, type AxNode, type FrameInput, type Hit } from '../tree.js'
import {
  type Ref,
  type Point,
  type Run,
  type Problem,
  SNAPSHOT_MAX,
  WORLD,
  Gone,
  DialogOpened,
  stale,
} from './shared.js'
import { PageSession } from './session.js'

export abstract class PageElements extends PageSession {
  protected async read(run: Run): Promise<Page> {
    try {
      return await this.race(run, this.frames.read())
    } catch (e) {
      if (e instanceof ActionError || e instanceof DialogOpened) throw e
      throw new Gone((e as Error).message)
    }
  }

  protected number(page: Page, frame: FrameInput, node: AxNode): number {
    const at = page.frames.get(frame)!
    const key = `${at.sessionId ?? ''}/${at.frameId}/${at.loaderId}/${node.backendDOMNodeId}`
    let n = this.numbers.get(key)
    if (n === undefined) {
      n = ++this.lastRef
      this.numbers.set(key, n)
      this.refs.set(n, { ...at, node: node.backendDOMNodeId! })
    }
    return n
  }

  protected async snapshot(run: Run, a: Extract<BrowserPageAction, { do: 'snapshot' }>): Promise<string> {
    const within = a.within ? await this.one(run, parseTarget(a.within)) : undefined
    let page: Page | undefined
    // If it navigates while reading, read the new document again.
    while (!page)
      try {
        page = await this.read(run)
      } catch (e) {
        if (!(e instanceof Gone)) throw e
        await this.pause(run, 100)
      }
    const p = page
    const at = within && [...p.frames].find(([, r]) => r.frameId === within.frameId && r.loaderId === within.loaderId)
    if (within && !at?.[0].nodes.some((n) => n.backendDOMNodeId === within.node)) throw stale()
    return render(p.root, {
      ref: (f, n) => this.number(p, f, n),
      max: a.max ?? SNAPSHOT_MAX,
      full: a.full || !!within,
      ...(a.interactive ? { interactive: true } : {}),
      ...(within && at ? { within: { frame: at[0], node: within.node } } : {}),
    }).text
  }

  /** Finds all elements that match the target. */
  protected async find(run: Run, t: Exclude<Target, { by: 'ref' }>): Promise<{ ref: Ref; label: string }[]> {
    if (t.by === 'css') return this.query(run, t.css)
    const page = await this.read(run)
    const hits = t.by === 'role' ? findRole(page.root, t.role, t.name) : findText(page.root, t.text)
    return hits.map((h: Hit) => ({
      ref: { ...page.frames.get(h.frame)!, node: h.node.backendDOMNodeId! },
      label: `@${this.number(page, h.frame, h.node)} ${describe(h)}`,
    }))
  }

  protected async query(run: Run, css: string): Promise<{ ref: Ref; label: string }[]> {
    const out: { ref: Ref; label: string }[] = []
    for (const sessionId of this.frames.sessions()) {
      try {
        for (const f of await this.race(run, this.frames.list(sessionId))) {
          const at: FrameRef = { sessionId, frameId: f.id, loaderId: f.loaderId }
          const expression = `(${QUERY})(${JSON.stringify(css)})`
          const r = await this.call(
            run,
            'Runtime.evaluate',
            { expression, contextId: await this.world(run, at) },
            sessionId,
          )
          if (r.exceptionDetails) throw new ActionError('bad_request', `Invalid CSS selector: ${css.slice(0, 200)}`)
          const { result } = await this.call(
            run,
            'Runtime.getProperties',
            { objectId: r.result.objectId, ownProperties: true },
            sessionId,
          )
          for (const p of result) {
            if (!/^\d+$/.test(p.name) || !p.value?.objectId) continue
            const { node } = await this.call(run, 'DOM.describeNode', { objectId: p.value.objectId }, sessionId)
            out.push({ ref: { ...at, node: node.backendNodeId }, label: String(p.value.description ?? node.nodeName) })
          }
        }
      } catch (e) {
        if (sessionId === undefined || !(e instanceof Gone)) throw e
      }
    }
    return out
  }

  /** Finds exactly one. If there is none, waits until it appears. If there are several, does not choose. */
  protected async one(run: Run, t: Target): Promise<Ref> {
    if (t.by === 'ref') {
      const ref = this.refs.get(t.ref)
      if (!ref) throw new ActionError('stale_ref', `There is no ref @${t.ref}. Read it again with snapshot.`)
      if (!this.frames.has(ref.sessionId)) throw stale()
      const frames = await this.race(run, this.frames.list(ref.sessionId)).catch((e: unknown) => {
        if (e instanceof ActionError || e instanceof DialogOpened) throw e
        throw stale()
      })
      if (!frames.some((f) => f.id === ref.frameId && f.loaderId === ref.loaderId)) throw stale()
      return ref
    }
    for (;;) {
      let hits: { ref: Ref; label: string }[] = []
      try {
        hits = await this.find(run, t)
      } catch (e) {
        if (!(e instanceof Gone)) throw e
      }
      if (hits.length === 1) {
        if (run.why?.code === 'not_found') run.why = undefined
        return hits[0]!.ref
      }
      if (hits.length > 1)
        throw new ActionError(
          'ambiguous',
          `${hits.length} elements match: ${hits
            .slice(0, 8)
            .map((h) => h.label)
            .join(', ')}. Use a ref (@3) or a narrower target.`,
        )
      run.why = new ActionError(
        'not_found',
        `Element not found: ${targetText(t)}. Look at the current screen with snapshot.`,
      )
      if (Date.now() > run.deadline - 250) throw run.why
      await this.pause(run, 200)
    }
  }

  protected async shown(run: Run, t: Target): Promise<boolean> {
    let refs: Ref[]
    try {
      refs = t.by === 'ref' ? [await this.one(run, t)] : (await this.find(run, t)).map((h) => h.ref)
    } catch (e) {
      if (e instanceof Gone || (e instanceof ActionError && e.code === 'stale_ref')) return false
      throw e
    }
    for (const ref of refs) {
      const r = (await this.apply(run, ref, PROBE, [false]).catch((e: unknown) => {
        if (e instanceof Gone) return { error: 'detached' }
        throw e
      })) as Problem
      if (!r.error || r.error === 'outside' || r.error === 'disabled') return true
    }
    return false
  }

  /** An isolated world that does not mix with the page's code. */
  protected async world(run: Run, at: FrameRef): Promise<number> {
    const known = this.worlds.get(at.frameId)
    if (known !== undefined) return known
    const r = await this.call(run, 'Page.createIsolatedWorld', { frameId: at.frameId, worldName: WORLD }, at.sessionId)
    this.worlds.set(at.frameId, r.executionContextId)
    return r.executionContextId
  }

  protected async apply(run: Run, ref: Ref, fn: string, args: unknown[] = []): Promise<unknown> {
    const executionContextId = await this.world(run, ref)
    let object
    try {
      ;({ object } = await this.call(
        run,
        'DOM.resolveNode',
        { backendNodeId: ref.node, executionContextId },
        ref.sessionId,
      ))
    } catch (e) {
      // If the document changed, the isolated world must be created again too.
      if (e instanceof Gone) this.worlds.delete(ref.frameId)
      throw e
    }
    const r = await this.call(
      run,
      'Runtime.callFunctionOn',
      {
        functionDeclaration: fn,
        objectId: object.objectId,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
      },
      ref.sessionId,
    )
    if (r.exceptionDetails)
      throw new Error(`A function in the page failed: ${r.exceptionDetails.exception?.description ?? ''}`)
    return r.result.value
  }

  /** Runs a function on the target. If it is disabled, waits until it is enabled. */
  protected async onElement(
    run: Run,
    target: string,
    fn: string,
    args: unknown[] = [],
  ): Promise<{ ref: Ref; value: Record<string, unknown> }> {
    const t = parseTarget(target)
    for (;;) {
      const ref = await this.one(run, t)
      let value: Problem
      try {
        value = (await this.apply(run, ref, fn, args)) as Problem
      } catch (e) {
        if (!(e instanceof Gone)) throw e
        value = { error: 'detached' }
      }
      if (!value.error) {
        run.why = undefined
        return { ref, value: value as Record<string, unknown> }
      }
      await this.retry(run, t, value)
    }
  }

  /** Checks whether waiting can solve the problem. If not, reports the reason. */
  protected async retry(run: Run, t: Target, p: Problem): Promise<void> {
    const fail = (m: string) => new ActionError('not_actionable', `${targetText(t)}: ${m}`)
    if (p.error === 'detached' && t.by === 'ref') throw stale()
    if (p.error === 'use') throw fail(`Use ${p.use} for this element.`)
    if (p.error === 'value')
      throw fail('The field does not accept this value. Write dates like 2026-12-31 and times like 13:30.')
    if (p.error === 'focus')
      throw fail('This element does not take the focus. Choose the input field or button inside it.')
    if (p.error === 'single') throw fail('Only one can be selected.')
    if (p.error === 'option')
      throw new ActionError('not_found', `${targetText(t)}: There is no such option. Options: ${p.options!.join(', ')}`)
    const why: Record<string, string> = {
      disabled: 'It is disabled.',
      hidden: 'It is not visible on the screen.',
      outside: 'It cannot be scrolled into view.',
      covered: `Another element covers it (${p.by ?? ''}).`,
      moving: 'It keeps moving.',
      detached: 'It keeps disappearing.',
    }
    run.why = fail(why[p.error!] ?? p.error!)
    if (Date.now() > run.deadline - 150) throw run.why
    await this.pause(run, 100)
  }

  /** Scrolls the target into view and, once it stops, returns where to click in the coordinates of the top page. */
  protected async point(run: Run, target: string, hit: boolean | 'click' = true): Promise<Point> {
    const t = parseTarget(target)
    let last: Point | undefined
    for (;;) {
      const ref = await this.one(run, t)
      let p: Problem & { x?: number; y?: number } = { error: 'detached' }
      let at: Point | undefined
      try {
        await this.call(run, 'DOM.scrollIntoViewIfNeeded', { backendNodeId: ref.node }, ref.sessionId).catch(
          (e: unknown) => {
            // For an element without a box, the reason is determined below.
            if (e instanceof Gone || e instanceof ActionError || e instanceof DialogOpened) throw e
          },
        )
        p = (await this.apply(run, ref, PROBE, [hit])) as typeof p
        if (!p.error) {
          const top = await this.toTop(run, ref, { x: p.x!, y: p.y! }, !!hit)
          if (top) at = top
          else p = { error: 'covered', by: 'an element outside the iframe' }
        }
      } catch (e) {
        if (!(e instanceof Gone)) throw e
      }
      if (at) {
        run.why = undefined
        if (last && Math.abs(last.x - at.x) < 1 && Math.abs(last.y - at.y) < 1) return (run.point = at)
        last = at
        if (Date.now() > run.deadline - 150) await this.retry(run, t, { error: 'moving' })
        await this.pause(run, 30)
        continue
      }
      last = undefined
      await this.retry(run, t, p)
    }
  }

  /** What is at that spot of the session. Also looks inside iframes in the same process. */
  protected async hit(run: Run, sessionId: string | undefined, p: Point): Promise<{ node?: number; frameId?: string }> {
    const m = await this.call(run, 'Page.getLayoutMetrics', {}, sessionId)
    const { pageX, pageY } = m.cssLayoutViewport
    const at = { x: Math.round(p.x + pageX), y: Math.round(p.y + pageY), includeUserAgentShadowDOM: false }
    const r = await this.call(run, 'DOM.getNodeForLocation', at, sessionId).catch((e: unknown) => {
      // There is nothing at that spot.
      if (e instanceof Gone) return { backendNodeId: undefined, frameId: undefined }
      throw e
    })
    return { node: r.backendNodeId, frameId: r.frameId }
  }

  /** Converts a spot in the element (from its top left) to coordinates of the top page. Returns nothing if something else covers the iframe. */
  protected async toTop(run: Run, ref: Ref, inside: Point, hit: boolean): Promise<Point | undefined> {
    const { object } = await this.call(run, 'DOM.resolveNode', { backendNodeId: ref.node }, ref.sessionId)
    const el = await this.call(
      run,
      'Runtime.callFunctionOn',
      {
        functionDeclaration: 'function () { return this.nodeType === 1 ? this : this.parentElement }',
        objectId: object.objectId,
      },
      ref.sessionId,
    )
    const { model } = await this.call(run, 'DOM.getBoxModel', { objectId: el.result.objectId }, ref.sessionId)
    const b: number[] = model.border
    let x = Math.min(b[0]!, b[2]!, b[4]!, b[6]!) + inside.x
    let y = Math.min(b[1]!, b[3]!, b[5]!, b[7]!) + inside.y
    // Covering within its own document was already checked.
    if (hit && ref.frameId !== this.mainFrame && (await this.hit(run, ref.sessionId, { x, y })).frameId !== ref.frameId)
      return undefined
    for (let s = ref.sessionId; s !== undefined;) {
      const parent = this.frames.parent(s)
      const [top] = await this.race(run, this.frames.list(s))
      const owner = await this.call(run, 'DOM.getFrameOwner', { frameId: top!.id }, parent)
      const box = await this.call(run, 'DOM.getBoxModel', { backendNodeId: owner.backendNodeId }, parent)
      x += box.model.content[0]
      y += box.model.content[1]
      if (hit && (await this.hit(run, parent, { x, y })).node !== owner.backendNodeId) return undefined
      s = parent
    }
    return { x, y }
  }

  /** Finds where to act, tells the watching screen, waits for the cursor to get there, and returns the spot after that. */
  protected async aimed(run: Run, target: string, hit?: boolean | 'click'): Promise<Point> {
    const at = await this.point(run, target, hit)
    const shown = this.opts.onAim?.({ ...at, press: hit === 'click' })
    if (!shown) return at
    const from = Date.now()
    await this.race(run, shown)
    // The time spent on showing it does not count toward the action's limit.
    run.deadline += Date.now() - from
    return this.point(run, target, hit)
  }

  protected async mouse(
    run: Run,
    type: string,
    at: Point,
    o: { button?: string; clickCount?: number; buttons?: number } = {},
  ) {
    const buttons = o.buttons ?? (type === 'mousePressed' ? (o.button === 'right' ? 2 : 1) : 0)
    await this.call(run, 'Input.dispatchMouseEvent', { type, ...at, ...o, buttons })
  }

  /** Does not leave the button pressed. Releases it outside the screen, so it becomes neither a click nor a drop. */
  protected letGo(button: string): void {
    const up = { type: 'mouseReleased', x: -1, y: -1, button, buttons: 0, clickCount: 1 }
    void this.cdp.send('Input.dispatchMouseEvent', up).catch(() => {})
  }

  protected async fill(run: Run, target: string, text: string): Promise<void> {
    run.point = await this.aimed(run, target, false)
    const { ref, value } = await this.onElement(run, target, PREPARE_FILL, [text])
    if (value.done) return
    if (text !== '') await this.call(run, 'Input.insertText', { text })
    else if (!value.empty) {
      const { text: _t, ...key } = parseKeys('Delete')
      await this.call(run, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
      await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    }
    // If the field navigates right after typing, there is nothing to check.
    const got = await this.apply(run, ref, CHECK_FILL, [text]).catch((e: unknown) => {
      if (e instanceof Gone) return 'ok'
      throw e
    })
    if (got === 'empty') throw new ActionError('not_actionable', `${target}: The text did not go in.`)
    if (got === 'differs')
      run.notes.push(
        'The value of the field differs from the typed text. The page changed the text or limited its length.',
      )
  }

  protected async scroll(
    run: Run,
    a: { target?: string | undefined; dx?: number | undefined; dy?: number | undefined },
  ): Promise<void> {
    const size = await this.call(run, 'Page.getLayoutMetrics')
    const view = { w: size.cssLayoutViewport.clientWidth, h: size.cssLayoutViewport.clientHeight }
    const at = a.target ? await this.point(run, a.target, false) : { x: view.w / 2, y: view.h / 2 }
    if (a.target && a.dx === undefined && a.dy === undefined) return
    const deltaX = a.dx ?? 0
    const deltaY = a.dy ?? (a.dx === undefined ? Math.round(view.h * 0.8) : 0)
    await this.call(run, 'Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX, deltaY })
    await this.pause(run, 200)
  }

  protected async dragTo(run: Run, from: string, to: string): Promise<void> {
    // Before dragging, check that there is a place to drop.
    await this.one(run, parseTarget(to))
    const a = await this.aimed(run, from, 'click')
    this.drag = undefined
    await this.call(run, 'Input.setInterceptDrags', { enabled: true })
    const held = { button: 'left', buttons: 1 }
    let down = false
    let b = a
    try {
      await this.mouse(run, 'mouseMoved', a)
      await this.mouse(run, 'mousePressed', a, { button: 'left', clickCount: 1 })
      down = true
      for (const d of [3, 8]) await this.mouse(run, 'mouseMoved', { x: a.x + d, y: a.y + d }, held)
      await this.pause(run, 50)
      b = await this.aimed(run, to, false)
      const data = this.drag as object | undefined
      if (data) {
        for (const type of ['dragEnter', 'dragOver', 'drop'])
          await this.call(run, 'Input.dispatchDragEvent', { type, ...b, data })
      } else
        for (let i = 1; i <= 8; i++)
          await this.mouse(run, 'mouseMoved', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }, held)
      await this.mouse(run, 'mouseReleased', b, { button: 'left', clickCount: 1 })
      down = false
    } finally {
      if (down) this.letGo('left')
      void this.cdp.send('Input.setInterceptDrags', { enabled: false }).catch(() => {})
    }
    return this.settle(run)
  }

  protected async upload(run: Run, target: string, files: string[]): Promise<void> {
    const { ref, value } = await this.onElement(run, target, IS_FILE)
    if (files.length > 1 && !value.multiple)
      throw new ActionError('not_actionable', `${target}: It accepts only one file.`)
    await this.call(run, 'DOM.setFileInputFiles', { files, backendNodeId: ref.node }, ref.sessionId)
    return this.settle(run)
  }

  /** Only reads a value. Chromium refuses code that changes the page. */
}
const targetText = (t: Target) =>
  t.by === 'ref'
    ? `@${t.ref}`
    : t.by === 'css'
      ? `css ${t.css}`
      : t.by === 'text'
        ? `text ${JSON.stringify(t.text)}`
        : `${t.role}${t.name ? ` ${JSON.stringify(t.name)}` : ''}`
