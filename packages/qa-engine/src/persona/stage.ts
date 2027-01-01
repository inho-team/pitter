import type { Browser, BrowserContext, Frame, Page } from '@playwright/test'
import type { QaCheckFinding } from '../contract.js'
import { throttle } from '../network.js'
import { checkAccessibility, checkLayout } from '../page-checks.js'
import { watchRuntime } from '../runtime.js'
import type { HandAction } from './actions.js'
import type { Act, Stage } from './loop.js'
import { pageSize, type Persona } from './personas.js'
import { AriaTree, describeScreen, refsOf, type Choice, type InView } from './screen.js'
import { mistype } from './typos.js'

const SETTLE_MS = 3000
const WAIT_MS = 5000
const ELEMENT_MS = 2000
const KEY_PAUSE_MS = 120
/** A dialog takes the focus a moment after it opens. */
const FOCUS_MS = 500
/** These only move the focus or the page, so where they started says nothing about a problem. */
const MOVING_KEY = /(?:Tab|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End)$/
const PHONE_PIXEL_RATIO = 2

/** What a goal needs from the app under check. */
export type AppGoal = {
  /** Names the goal in views, files and findings. */
  id: string
  /** The plain wish the persona gets. */
  wish: string
  /** Opens the app at its starting point and returns the frame that shows it. */
  open(page: Page): Promise<Frame>
  /** Replaces the theme of the persona for this goal. `open` must open the app in it. */
  theme?: Persona['theme']
  /** The objective check. The persona never hears about it. */
  reached(frame: Frame): Promise<boolean>
}

/** Window, zoom, touch, theme and language of a persona. */
export const newContext = (browser: Browser, persona: Persona): Promise<BrowserContext> => {
  const touch = persona.input === 'touch'
  return browser.newContext({
    viewport: pageSize(persona),
    deviceScaleFactor: touch ? PHONE_PIXEL_RATIO : persona.zoom,
    hasTouch: touch,
    isMobile: touch,
    colorScheme: persona.theme,
    locale: persona.lang === 'ko' ? 'ko-KR' : 'en-US',
    timezoneId: 'Asia/Seoul',
  })
}

/** Runs in the page. Says whether an element is in view, and whether something lies over it. */
async function sight(element: Element): Promise<'free' | 'covered' | undefined> {
  // The observer knows every scrolling or clipping parent.
  const { left, top, width, height } = await new Promise<DOMRectReadOnly>((resolve) => {
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect()
      resolve(entry!.intersectionRect)
    })
    observer.observe(element)
  })
  if (width < 2 || height < 2) return undefined
  const hit = document.elementFromPoint(left + width / 2, top + height / 2)
  return !hit || element.contains(hit) || hit.contains(element) ? 'free' : 'covered'
}

/** Runs in the page. The name a person would use for the focused item. */
function focusedLabel(): string | undefined {
  const element = document.activeElement
  if (!element || element === document.body || element.tagName === 'IFRAME') return undefined
  const text = (labels: Iterable<HTMLElement | null>) => Array.from(labels, (label) => label?.innerText).join(' ')
  const named = element.getAttribute('aria-labelledby')?.split(/\s+/) ?? []
  const labels = [text(named.map((id) => document.getElementById(id))), element.getAttribute('aria-label')]
  const words = [...labels, text((element as HTMLInputElement).labels ?? [])]
  const own = [(element as HTMLElement).innerText, element.getAttribute('title'), element.getAttribute('placeholder')]
  const label = [...words, ...own].find((text) => text?.trim())
  // Other ways to name an item exist, so an item is not called nameless here.
  return label ? label.replace(/\s+/g, ' ').trim().slice(0, 60) : `another ${element.getAttribute('role') ?? 'item'}`
}

/** Names an item the same way for every hand, so a complaint after a click matches one after a key. */
const itemPlace = (label: string) => `item "${label.replace(/\d+/g, '#').slice(0, 60)}"`

export class BrowserStage implements Stage {
  private choices: ReadonlyMap<number, Choice> = new Map()

  private constructor(
    private readonly page: Page,
    private readonly frame: Frame,
    private readonly persona: Persona,
    private readonly goal: AppGoal,
    private readonly random: () => number,
    private readonly runtimeFaults: () => QaCheckFinding[],
  ) {}

  /** Applies every limit before the app loads. */
  static async open(context: BrowserContext, persona: Persona, goal: AppGoal, random: () => number) {
    // tsx, which runs the personas, wraps named functions in a helper that a page does not have.
    await context.addInitScript('globalThis.__name ??= (named) => named')
    const page = await context.newPage()
    const runtime = watchRuntime(page)
    if (persona.network) {
      const { latencyMs, downKbps, upKbps } = persona.network
      // 1 kbit/s is 125 bytes per second.
      await throttle(page, { latency: latencyMs, download: downKbps * 125, upload: upKbps * 125 })
    }
    const frame = await goal.open(page)
    return new BrowserStage(page, frame, persona, goal, random, runtime)
  }

  reached = () => this.goal.reached(this.frame)

  async look() {
    const picture = await this.settle()
    const nodes = AriaTree.parse(await this.page.ariaSnapshotJSON({ mode: 'ai' }))
    const { text, choices } = describeScreen(nodes, {
      inView: await this.inView(refsOf(nodes)),
      hidden: { secrets: await this.passwords(), origin: new URL(this.page.url()).origin },
      numbered: this.persona.input !== 'keyboard',
    })
    this.choices = choices
    return { elements: text, picture }
  }

  async act(action: HandAction): Promise<Act> {
    const before = await this.page.screenshot()
    const act = await this.perform(action)
    if (act.error) return act
    await this.page.waitForTimeout(300)
    const same = before.equals(await this.settle())
    return { ...act, result: `${act.result}${same ? ' Nothing on the screen changed.' : ''}`.trim() }
  }

  /** Runtime faults of the whole session, then the measured checks if the persona asks for them. */
  async faults(): Promise<QaCheckFinding[]> {
    const runtime = this.runtimeFaults()
    if (!this.persona.measure) return runtime
    const measured = await checkAccessibility(this.frame)
    return [...runtime, ...measured, ...(await checkLayout(this.frame, pageSize(this.persona)))]
  }

  /** Takes pictures until two in a row are the same. A screen that keeps moving is used as it is. */
  private async settle(): Promise<Buffer> {
    const until = Date.now() + SETTLE_MS
    let last = await this.page.screenshot()
    while (Date.now() < until) {
      await this.page.waitForTimeout(250)
      const next = await this.page.screenshot()
      if (next.equals(last)) return next
      last = next
    }
    return last
  }

  private async inView(refs: readonly string[]): Promise<InView> {
    const seen = await Promise.all(
      refs.map(async (ref) => {
        // An element can go away while the screen is read. Then it is not in view.
        const view = await this.page
          .getByRef(ref)
          .evaluate(sight, undefined, { timeout: ELEMENT_MS })
          .catch(() => undefined)
        return view ? ([[ref, view]] as const) : []
      }),
    )
    return new Map(seen.flat())
  }

  private async passwords(): Promise<Set<string>> {
    const read = (frame: Frame) =>
      frame.locator('input[type=password]').evaluateAll((fields) => fields.map((f) => (f as HTMLInputElement).value))
    const values = await Promise.all(this.page.frames().map(read))
    return new Set(values.flat().filter(Boolean))
  }

  private async perform(action: HandAction): Promise<Act> {
    switch (action.do) {
      case 'click':
        return this.point(action.ref)
      case 'type':
        return this.type(action)
      case 'press':
        return this.press(action.key, action.times)
      case 'scroll':
        return this.scroll(action.direction)
      case 'wait':
        await this.page.waitForTimeout(WAIT_MS)
        return { did: `I waited ${WAIT_MS / 1000} seconds.`, result: '', where: 'waiting', anywhere: true }
    }
  }

  /** Clicks or taps the spot like a finger does: whatever lies on top there gets it. */
  private async point(ref: number): Promise<Act> {
    // The schema already refuses this. The check keeps the limit even if a schema is changed by mistake.
    if (this.persona.input === 'keyboard') throw new Error('A keyboard persona cannot point at the screen')
    const choice = this.choices.get(ref)
    const verb = this.persona.input === 'touch' ? 'tapped' : 'clicked'
    if (!choice)
      return {
        did: `I looked for item ${ref}.`,
        result: 'There is no such number.',
        where: 'unknown item',
        error: 'bad ref',
      }
    const act: Act = { did: `I ${verb} ${choice.role} "${choice.label}".`, result: '', where: itemPlace(choice.label) }
    try {
      const box = await this.page.getByRef(choice.ref).boundingBox({ timeout: ELEMENT_MS })
      if (!box) throw new Error('The element has no box')
      const { width, height } = pageSize(this.persona)
      const middle = (from: number, length: number, limit: number) =>
        (Math.max(from, 0) + Math.min(from + length, limit)) / 2
      const [x, y] = [middle(box.x, box.width, width), middle(box.y, box.height, height)]
      if (this.persona.input === 'touch') await this.page.touchscreen.tap(x, y)
      else await this.page.mouse.click(x, y)
    } catch (error) {
      return { ...act, result: 'It was gone before I got to it.', error: String(error) }
    }
    return choice.named
      ? { ...act, replay: { do: 'click', target: `loc=role:${choice.role}[name=${choice.label}]` } }
      : act
  }

  private async type(action: Extract<HandAction, { do: 'type' }>): Promise<Act> {
    const place = 'ref' in action ? await this.point(action.ref) : undefined
    if (place?.error) return place
    if (action.clear) {
      await this.page.keyboard.press('ControlOrMeta+A')
      await this.page.keyboard.press('Backspace')
    }
    const typed = mistype(action.text, this.persona.typoRate, this.random)
    await this.page.keyboard.type(typed)
    const where = place?.where ?? itemPlace((await this.focused()) ?? 'nothing')
    return {
      did: `I typed "${action.text}" into ${where}.`,
      // A person knows that a wrong letter may be their own. Without this, the app gets the blame.
      result: this.persona.typoRate > 0 ? 'I typed fast, so I may have made typing mistakes.' : '',
      where,
      ...(place?.replay?.do === 'click' ? { replay: { do: 'fill', target: place.replay.target, text: typed } } : {}),
      ...(typed === action.text ? {} : { mistyped: typed }),
    }
  }

  private async press(key: string, times: number): Promise<Act> {
    const from = await this.focused()
    const trail: string[] = []
    for (let i = 0; i < times; i++) {
      await this.page.keyboard.press(key)
      await this.page.waitForTimeout(i === times - 1 ? FOCUS_MS : KEY_PAUSE_MS)
      trail.push((await this.focused()) ?? 'nothing')
    }
    const moved = trail.some((label) => label !== from)
    return {
      did: `I pressed ${key}${times > 1 ? ` ${times} times` : ''}.`,
      result: moved ? `The focus went to: ${trail.map((label) => `"${label}"`).join(', ')}.` : '',
      ...(from === undefined || MOVING_KEY.test(key)
        ? { where: `pressing ${key}`, anywhere: true }
        : { where: itemPlace(from) }),
      ...(times === 1 ? { replay: { do: 'press', keys: key } } : {}),
    }
  }

  private async scroll(direction: 'up' | 'down'): Promise<Act> {
    const { width, height } = pageSize(this.persona)
    const distance = Math.round(height * 0.7)
    await this.page.mouse.move(width / 2, height / 2)
    await this.page.mouse.wheel(0, direction === 'down' ? distance : -distance)
    return { did: `I scrolled ${direction}.`, result: '', where: `scrolling ${direction}`, anywhere: true }
  }

  private async focused(): Promise<string | undefined> {
    const labels = await Promise.all(
      this.page.frames().map((frame) =>
        frame.evaluate(focusedLabel).catch((error: unknown) => {
          // A frame can load another page or go away meanwhile. Any other error would tell the persona something false.
          if (!frame.isDetached() && !/context was destroyed|navigat|closed/i.test(String(error))) throw error
          return undefined
        }),
      ),
    )
    return labels.findLast(Boolean)
  }
}
