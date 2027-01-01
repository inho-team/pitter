import type { CDPSession, ElementHandle, Frame } from '@playwright/test'
import * as fc from 'fast-check'
import type { QaCheckFinding } from './contract.js'

const hangul = fc.integer({ min: 0xac00, max: 0xd7a3 }).map((code) => String.fromCodePoint(code))
const letters = fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz '), minLength: 1, maxLength: 40 })

/** Two neighbouring letters change places. */
const typo = fc.tuple(letters, fc.nat()).map(([text, n]) => {
  const at = n % text.length
  return text.slice(0, at) + (text[at + 1] ?? '') + text[at] + text.slice(at + 2)
})

/** Korean syllables that an input method composes. */
export const koreanText = fc.array(hangul, { minLength: 1, maxLength: 12 }).map((all) => all.join(''))

/** Text of one line that people do type and that layouts and parsers get wrong. */
export const stressText: fc.Arbitrary<string> = fc.oneof(
  letters,
  typo,
  koreanText,
  // Families, flags and skin tones are several code points that look like one character.
  fc
    .array(fc.constantFrom('👩‍👩‍👧‍👦', '🇰🇷', '👍🏽', '🫠', '❤️‍🔥', 'e\u0301'), { minLength: 1, maxLength: 30 })
    .map((all) => all.join('')),
  fc.constantFrom('<b>bold</b>', '**_`[', '${1+1}', '../../etc', '  ', 'مرحبا hello', 'null'),
  // One word that cannot wrap, and one very long message.
  fc.integer({ min: 200, max: 5000 }).map((length) => 'W'.repeat(length)),
  fc.integer({ min: 100, max: 2000 }).map((times) => 'long text '.repeat(times).trim()),
)

/** One thing an impatient person does. `at` picks from the elements that are usable at that moment. */
export type Gesture =
  | { do: 'click'; at: number; times: number }
  | { do: 'tabs'; at: number[] }
  | { do: 'type'; at: number; text: string }
  | { do: 'compose'; at: number; text: string }
  | { do: 'press'; keys: string }
  | { do: 'scroll'; at: number; by: number }

const at = fc.nat({ max: 9999 })
export const gestures = (maxLength: number): fc.Arbitrary<Gesture[]> =>
  fc.array(
    fc.oneof(
      {
        weight: 5,
        arbitrary: fc.record({ do: fc.constant('click' as const), at, times: fc.constantFrom(1, 1, 2, 5) }),
      },
      {
        weight: 3,
        arbitrary: fc.record({ do: fc.constant('tabs' as const), at: fc.array(at, { minLength: 2, maxLength: 8 }) }),
      },
      { weight: 2, arbitrary: fc.record({ do: fc.constant('type' as const), at, text: stressText }) },
      { weight: 2, arbitrary: fc.record({ do: fc.constant('compose' as const), at, text: koreanText }) },
      {
        weight: 2,
        arbitrary: fc.record({
          do: fc.constant('press' as const),
          keys: fc.constantFrom('Escape', 'Enter', 'Tab', 'Shift+Tab', 'ArrowDown', 'ArrowUp', 'Backspace'),
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({ do: fc.constant('scroll' as const), at, by: fc.constantFrom(-2000, -300, 300, 2000) }),
      },
    ),
    { maxLength },
  )

export type Surface = {
  /** What may be clicked. */
  controls: string
  fields: string
  tabs: string
  /** Elements that leave the page or open a system window. Their contents are left alone too. */
  avoid: string
}

type Target = { element: ElementHandle<Element>; name: string }

/** Picks among elements a person could click now: on screen, enabled and not covered. */
async function pick(frame: Frame, selector: string, index: number, avoid: string): Promise<Target | null> {
  const found = await frame.evaluateHandle(
    ({ selector, index, avoid }) => {
      const usable = [...document.querySelectorAll(selector)].filter((el) => {
        if (!el.checkVisibility() || el.matches(':disabled') || (avoid && el.closest(avoid))) return false
        const { left, top, width, height } = el.getBoundingClientRect()
        const front = document.elementFromPoint(left + width / 2, top + height / 2)
        return !!front && (el.contains(front) || front.contains(el))
      })
      return usable[index % usable.length] ?? null
    },
    { selector, index, avoid },
  )
  const element = found.asElement()
  if (!element) return null
  const name = await element.evaluate((el) => {
    const text = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent?.trim() || el.id
    return `${el.getAttribute('role') ?? el.localName} "${(text ?? '').replace(/\s+/g, ' ').slice(0, 60)}"`
  })
  return { element, name }
}

/** Composes text one syllable at a time, as a Korean input method does. The page gets real composition events. */
export async function compose(cdp: CDPSession, text: string): Promise<void> {
  for (const syllable of text) {
    // The first consonant shows before the whole syllable does.
    const first = syllable.normalize('NFD')[0]!
    for (const step of [first, syllable])
      await cdp.send('Input.imeSetComposition', { text: step, selectionStart: step.length, selectionEnd: step.length })
    await cdp.send('Input.insertText', { text: syllable })
  }
}

// An element that goes away between looking and clicking is a normal result of hurry.
const click = ({ element }: Target, clickCount: number) =>
  element.click({ clickCount, force: true, noWaitAfter: true, timeout: 1000 }).then(
    () => true,
    () => false,
  )

async function enter(frame: Frame, target: Target | null, { do: how, text }: Extract<Gesture, { text: string }>) {
  if (!target || !(await click(target, 1))) return 'No field to type in'
  const page = frame.page()
  if (how === 'type') await page.keyboard.insertText(text)
  else {
    const cdp = await page.context().newCDPSession(page)
    await compose(cdp, text).finally(() => cdp.detach())
  }
  const cut = text.length > 60 ? ` (${text.length} characters)` : ''
  const did = how === 'type' ? 'Paste' : 'Type with a Korean input method'
  return `${did} ${JSON.stringify(text.slice(0, 60))}${cut} in ${target.name}`
}

/** Does one gesture with real mouse and keyboard input. Returns what it did in words, for the reproduction steps. */
export async function perform(frame: Frame, surface: Surface, gesture: Gesture): Promise<string> {
  const { mouse, keyboard } = frame.page()
  const find = (selector: string, index: number) => pick(frame, selector, index, surface.avoid)
  switch (gesture.do) {
    case 'click': {
      const target = await find(surface.controls, gesture.at)
      if (!target) return 'Nothing to click'
      const done = await click(target, gesture.times)
      return `Click ${target.name}${gesture.times > 1 ? ` ${gesture.times} times quickly` : ''}${done ? '' : ' (gone)'}`
    }
    case 'tabs': {
      const names: string[] = []
      for (const index of gesture.at) {
        const target = await find(surface.tabs, index)
        if (target && (await click(target, 1))) names.push(target.name)
      }
      return `Switch without waiting: ${names.join(', ') || 'no tabs'}`
    }
    case 'type':
    case 'compose':
      return enter(frame, await find(surface.fields, gesture.at), gesture)
    case 'press':
      // Keys go to the page around the frame until something in the frame has the focus.
      if (frame.parentFrame() && !(await frame.evaluate(() => document.hasFocus())))
        await (await frame.frameElement()).focus()
      await keyboard.press(gesture.keys)
      return `Press ${gesture.keys}`
    case 'scroll': {
      const target = await find('*', gesture.at)
      await target?.element.hover({ force: true, timeout: 1000 }).catch(() => {})
      await mouse.wheel(0, gesture.by)
      return `Scroll by ${gesture.by} over ${target?.name ?? 'the page'}`
    }
  }
}

export type Attempt = { findings: QaCheckFinding[]; steps: string[] }
export type FuzzResult = {
  runs: number
  /** The shortest failing sequence that was found. `path` replays only that one. */
  failure?: Attempt & { path: string; shrinks: number }
}

/** A sequence that fails throws this, because fast-check only sees exceptions. */
class Broken extends Error {
  constructor(readonly attempt: Attempt) {
    super(attempt.findings.map(({ rule, where }) => `${rule} ${where}`).join(', '))
  }
}

/**
 * Tries random inputs until one breaks something or the time is up, then looks for a shorter one that breaks the same
 * thing. The seed decides every input.
 */
export async function fuzz<T>(
  input: fc.Arbitrary<T>,
  attempt: (value: T) => Promise<Attempt>,
  { seed, path, limitMs }: { seed: number; path?: string | undefined; limitMs: number },
): Promise<FuzzResult> {
  let first: string[] | undefined
  let running: Promise<unknown> | undefined
  const broke: { error: unknown }[] = []
  const property = fc.property(input, async (value) => {
    // An error of the harness says nothing about the app, so there is nothing to shorten.
    if (broke.length) return
    const current = attempt(value).catch((error: unknown) => void broke.push({ error }))
    running = current
    const done = await current
    const rules = done?.findings.map(({ rule }) => rule) ?? []
    if (!done || !rules.length) {
      if (broke[0]) throw broke[0].error
      return
    }
    // While shortening, another problem would lead away from this one.
    first ??= rules
    if (rules.some((rule) => first!.includes(rule))) throw new Broken(done)
  })
  let result: FuzzResult | undefined
  await fc.assert(property, {
    seed,
    path: path ?? '',
    numRuns: 100_000,
    noDefaultPlugins: true,
    plugins: [
      fc.interruptAfterTimeLimit(limitMs),
      () => ({
        onAllRunsComplete({ numRuns, numShrinks, counterexamplePath, errorInstance }) {
          if (errorInstance instanceof Broken)
            result = {
              runs: numRuns,
              failure: { ...errorInstance.attempt, path: counterexamplePath!, shrinks: numShrinks },
            }
          else if (!errorInstance) result = { runs: numRuns }
        },
      }),
    ],
  })
  // At the time limit fast-check moves on while the last attempt still uses the browser.
  await running
  if (broke[0]) throw broke[0].error
  if (!result) throw new Error('fast-check ended without a result')
  return result
}
