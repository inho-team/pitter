import type { BrowserMark, BrowserPageAction, BrowserPickStep, DesignSize, Measured } from '@pitter/protocol'
import type { Cdp } from '../cdp.js'
import { ActionError } from '../errors.js'
import { FOCUS, ON_DROPDOWN, SELECT } from '../in-page.js'
import { parseKeys } from '../keys.js'
import { measurePage, type Probe } from '../measure.js'
import { pickAt, stepAt, type PickedAt } from '../pick-at.js'
import { markElements, pickElement, stepElement, type Mouse, type Picked } from '../pick.js'
import { parseTarget } from '../target.js'
import { hasText } from '../tree.js'
import {
  type ActionResult,
  type Run,
  type Dialog,
  type AttachOptions,
  ACTION_MS,
  LOAD_MS,
  EVALUATE_MS,
  MEASURE_MS,
  RESULT_MAX,
  FULL_HEIGHT_MAX,
  CONTROL_MS,
  sleep,
  Gone,
  DialogOpened,
  stale,
  explained,
} from './shared.js'
import { PageElements } from './elements.js'

/** Reads and operates one page. The caller decides who may operate it. */
export class PageDriver extends PageElements {
  static async attach(cdp: Cdp, opts: AttachOptions = {}): Promise<PageDriver> {
    const d = new PageDriver(cdp, opts)
    d.begin().catch(() => {})
    return d
  }

  /** Actions on one page run one after another. */
  run(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    const next = this.queue.then(() => this.perform(action, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /** Measures text, backgrounds and sizes on the current screen and, with focus, the looks while moving with Tab. size is the size already set. */
  measure(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured> {
    const next = this.queue.then(() => this.gauge(size, focus, signal))
    this.queue = next.catch(() => {})
    return next
  }

  /** Lets the user pick one element. undefined if canceled or if control changes. */
  async pickOne(signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined> {
    const old = this.picking
    old?.stop.abort()
    const stop = new AbortController()
    // Turn inspection on only after the previous pick has fully turned it off.
    const work = (old?.done ?? Promise.resolve()).then(async () => {
      await this.begin()
      return pickElement(this.cdp, this.frames, AbortSignal.any([signal, stop.signal]), mouse)
    })
    const mine = { stop, done: work.catch(() => {}) }
    this.picking = mine
    try {
      return await work
    } finally {
      if (this.picking === mine) this.picking = undefined
    }
  }

  async stepOne(step: BrowserPickStep): Promise<Picked | undefined> {
    await this.begin()
    return stepElement(this.cdp, this.frames, step)
  }

  /** The element at the spot (0..1) tapped on a remote screen. */
  async pickAt(at: { x: number; y: number }): Promise<PickedAt | undefined> {
    await this.begin()
    return pickAt(this.cdp, this.frames, at)
  }

  async stepAt(step: BrowserPickStep): Promise<PickedAt | undefined> {
    await this.begin()
    return stepAt(this.cdp, this.frames, step)
  }

  async mark(marks: BrowserMark[]): Promise<void> {
    await this.begin()
    await markElements(this.cdp, this.frames, marks)
  }

  private async perform(action: BrowserPageAction, signal: AbortSignal): Promise<ActionResult> {
    const loads = action.do === 'goto' || action.do === 'back' || action.do === 'reload'
    const ms = ('timeout' in action && action.timeout) || (loads ? LOAD_MS : ACTION_MS)
    const run: Run = { signal, deadline: Date.now() + ms, notes: [] }
    this.check(run)
    if (action.do === 'dialog') return { receipt: await this.answer(run, action) }
    await this.ready(run)
    this.chooser = false
    let value: unknown
    try {
      value = await this.perform1(run, action)
    } catch (e) {
      if (e instanceof Gone) throw stale()
      if (!(e instanceof DialogOpened)) throw explained(run, e)
      const open = this.dialog as { type: string; message: string } | undefined
      if (/^(wait|eval|snap|screen)/.test(action.do))
        throw new ActionError(
          'dialog_open',
          `${open?.type} dialog opened: ${JSON.stringify(open?.message)}. Answer it first.`,
        )
    }
    if (this.chooser) run.notes.push('The page tried to open a file picker. Use upload to add files.')
    const d = this.dialog as { type: string; message: string } | undefined
    return {
      receipt: {
        ...(value === undefined ? {} : { value }),
        ...(run.notes.length ? { notes: run.notes } : {}),
        ...(d ? { dialog: { type: d.type, message: d.message } } : {}),
      },
      ...(run.point ? { point: run.point } : {}),
    }
  }

  /** Attaches to the page and checks that no dialog is waiting for an answer. */
  private async ready(run: Run): Promise<void> {
    // A dialog that opened while attaching is also before the action starts, so report it with the same error.
    if (!this.dialog)
      await this.race(run, this.begin()).catch((e: unknown) => {
        if (!(e instanceof DialogOpened) && !this.dialog) throw e
      })
    if (this.dialog)
      throw new ActionError(
        'dialog_open',
        `${this.dialog.type} dialog is open: ${JSON.stringify(this.dialog.message)}. Answer it first with acceptDialog() or dismissDialog().`,
      )
  }

  private async perform1(run: Run, a: Exclude<BrowserPageAction, { do: 'dialog' }>): Promise<unknown> {
    switch (a.do) {
      case 'goto':
        return this.goto(run, a.url)
      case 'reload':
        this.main = { ...this.main, loaded: false, going: true }
        await this.call(run, 'Page.reload')
        return this.loaded(run)
      case 'back': {
        const h = await this.call(run, 'Page.getNavigationHistory')
        const to = h.entries[h.currentIndex - 1]
        if (!to) throw new ActionError('not_actionable', 'There is no page to go back to.')
        await this.call(run, 'Page.navigateToHistoryEntry', { entryId: to.id })
        return this.settle(run)
      }
      case 'click': {
        const at = await this.aimed(run, a.target, 'click')
        await this.mouse(run, 'mouseMoved', at)
        for (let n = 1; n <= (a.count ?? 1); n++) {
          const o = { button: a.button ?? 'left', clickCount: n }
          try {
            await this.mouse(run, 'mousePressed', at, o)
            await this.mouse(run, 'mouseReleased', at, o)
          } catch (e) {
            this.letGo(o.button)
            throw e
          }
        }
        return this.settle(run)
      }
      case 'hover':
        await this.mouse(run, 'mouseMoved', await this.aimed(run, a.target))
        return this.settle(run)
      case 'fill':
        await this.fill(run, a.target, a.text)
        return this.settle(run)
      case 'press': {
        const { text, ...key } = parseKeys(a.keys)
        if (a.target) await this.onElement(run, a.target, FOCUS)
        if (/^( |ArrowUp|ArrowDown|F4)$/.test(key.key)) {
          const r = await this.call(run, 'Runtime.evaluate', { expression: ON_DROPDOWN, returnByValue: true })
          if (r.result.value)
            throw new ActionError('not_actionable', 'Choose dropdown items with select, not with keys.')
        }
        await this.call(run, 'Input.dispatchKeyEvent', {
          type: text ? 'keyDown' : 'rawKeyDown',
          ...key,
          ...(text ? { text } : {}),
        })
        await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key, commands: undefined })
        return this.settle(run)
      }
      case 'select':
        await this.onElement(run, a.target, SELECT, [a.values])
        return this.settle(run)
      default:
        return this.otherAction(run, a)
    }
  }
  private async otherAction(
    run: Run,
    a: Exclude<
      BrowserPageAction,
      { do: 'dialog' | 'goto' | 'reload' | 'back' | 'click' | 'hover' | 'fill' | 'press' | 'select' }
    >,
  ): Promise<unknown> {
    switch (a.do) {
      case 'scroll':
        return this.scroll(run, a)
      case 'drag':
        return this.dragTo(run, a.from, a.to)
      case 'upload':
        return this.upload(run, a.target, a.paths)
      case 'waitForText':
        return this.until(
          run,
          a.gone ? `The text did not disappear: ${a.text}` : `The text did not appear: ${a.text}`,
          async () => {
            return hasText((await this.read(run)).root, a.text) !== (a.gone ?? false)
          },
        )
      case 'waitForSelector': {
        const t = parseTarget(a.target)
        return this.until(
          run,
          a.gone ? `The element did not disappear: ${a.target}` : `The element did not appear: ${a.target}`,
          async () => {
            const shown = await this.shown(run, t)
            return shown !== (a.gone ?? false)
          },
        )
      }
      case 'waitForURL':
        return this.until(run, `The address did not change: ${a.url}`, async () => {
          const [top] = await this.race(run, this.frames.list(undefined))
          return top!.url.includes(a.url) && this.main.dom && !this.main.going
        })
      case 'evaluate':
        return this.evaluate(run, a.code)
      case 'screenshot':
        return this.screenshot(run, a.full ?? false)
      case 'snapshot':
        return this.snapshot(run, a)
    }
  }

  private async gauge(size: DesignSize, focus: boolean, signal: AbortSignal): Promise<Measured> {
    const run: Run = { signal, deadline: Date.now() + MEASURE_MS, notes: [] }
    await this.ready(run)
    type Send = (method: string, params: object) => ReturnType<Cdp['send']>
    const using = (send: Send, world: () => Promise<number>): Pick<Probe, 'evaluate' | 'media'> => ({
      evaluate: async (expression) => {
        const contextId = await world()
        const r = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails)
          throw new Error(
            `Could not measure the screen: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
          )
        return r.result.value
      },
      media: async (features) => void (await send('Emulation.setEmulatedMedia', { features })),
    })
    const top = () => ({ sessionId: undefined, frameId: this.mainFrame, loaderId: this.main.loader })
    try {
      return await measurePage(
        {
          ...using(
            (m, p) => this.call(run, m, p),
            () => this.world(run, top()),
          ),
          tab: async (back) => {
            const key = parseKeys(back ? 'Shift+Tab' : 'Tab')
            await this.call(run, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
            await this.call(run, 'Input.dispatchKeyEvent', { type: 'keyUp', ...key })
          },
          pause: (ms) => this.pause(run, ms),
          cleanup: async (undo) => {
            const raw = using(
              (m, p) => this.cdp.send(m, p),
              async () => this.worlds.get(this.mainFrame) ?? 0,
            )
            // A page with an open dialog does not answer. Send the command and do not get stuck for long.
            await Promise.race([undo(raw).catch(() => {}), sleep(CONTROL_MS)])
          },
          gone: (e) => e instanceof Gone,
        },
        size,
        focus,
      )
    } catch (e) {
      if (e instanceof Gone)
        throw new ActionError('navigation_failed', 'The page changed while measuring. Measure it again.')
      const d = this.dialog as Dialog | undefined
      if (e instanceof DialogOpened)
        throw new ActionError(
          'dialog_open',
          `${d?.type} dialog opened: ${JSON.stringify(d?.message)}. Answer it first.`,
        )
      throw e
    }
  }

  private async evaluate(run: Run, code: string): Promise<unknown> {
    const r = await this.call(run, 'Runtime.evaluate', {
      expression: code,
      throwOnSideEffect: true,
      returnByValue: true,
      timeout: EVALUATE_MS,
    })
    if (r.exceptionDetails) {
      const why = String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      if (/side-effect/i.test(why))
        throw new ActionError(
          'script_error',
          'evaluate is only for reading values. Code that changes the page or waits does not run. Use actions such as click and fill.',
        )
      throw new ActionError('script_error', `evaluate failed: ${why.slice(0, 500)}`)
    }
    const value = r.result.value ?? null
    if ((JSON.stringify(value) ?? '').length > RESULT_MAX)
      throw new ActionError(
        'script_error',
        `The result is too large (up to ${RESULT_MAX} characters). Select only the values you need.`,
      )
    return value
  }

  private async screenshot(run: Run, full: boolean): Promise<string> {
    const m = full ? await this.call(run, 'Page.getLayoutMetrics') : undefined
    const height = m ? Math.min(m.cssContentSize.height, FULL_HEIGHT_MAX) : 0
    if (m && m.cssContentSize.height > height) run.notes.push(`Only the top ${height}px was captured.`)
    return this.capture(run, {
      format: 'png',
      ...(m
        ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: m.cssContentSize.width, height, scale: 1 } }
        : {}),
    })
  }
}
