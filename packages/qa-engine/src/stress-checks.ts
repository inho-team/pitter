import type { Frame } from '@playwright/test'
import type { QaCheckFinding } from './contract.js'

// What must hold after any sequence of actions. Each check names elements by selector, so it works on any page.

const broken = (rule: string, where: string, expected: string, actual: string): QaCheckFinding => ({
  severity: 'P1',
  category: 'stress',
  rule,
  where,
  expected,
  actual,
})

const visible = (frame: Frame, selector: string) => frame.locator(selector).filter({ visible: true })

export type AliveOptions = {
  /** The element the whole app is drawn in. */
  root: string
  /** What the app shows in place of a part that crashed. Such a crash is caught, so no error reaches the console. */
  crashed?: string
  limitMs?: number
}

/** The app is still drawn and its main thread answers. After `frozen`, every further call on the page would hang. */
export async function checkAlive(
  frame: Frame,
  { root, crashed, limitMs = 3000 }: AliveOptions,
): Promise<QaCheckFinding[]> {
  const drawn = frame.evaluate(
    (selector) =>
      new Promise<boolean>((resolve) =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            const el = document.querySelector(selector)
            resolve(!!el?.childElementCount && el.getBoundingClientRect().height > 0)
          }),
        ),
      ),
    root,
  )
  const late = Promise.withResolvers<'late'>()
  const timer = setTimeout(() => late.resolve('late'), limitMs)
  const answer = await Promise.race([drawn, late.promise]).finally(() => clearTimeout(timer))
  if (answer === 'late') {
    drawn.catch(() => {})
    return [broken('frozen', root, `The page answers within ${limitMs} ms`, 'No answer')]
  }
  if (!answer) return [broken('unmounted', root, 'The app is on screen', 'It is empty or gone')]
  if (!crashed || !(await visible(frame, crashed).count())) return []
  return [broken('crashed-part', crashed, 'Every part of the app is drawn', 'A crash notice took the place of a part')]
}

/** No two elements stand for the same thing. `key` is an attribute, or the shown text if it is left out. */
export async function checkUnique(
  frame: Frame,
  { items, key }: { items: string; key?: string },
): Promise<QaCheckFinding[]> {
  const keys = await frame
    .locator(items)
    .evaluateAll((all, name) => all.map((el) => (name ? el.getAttribute(name) : el.textContent)?.trim() ?? ''), key)
  const twice = [...new Set(keys.filter((value, at) => value && keys.indexOf(value) !== at))]
  return twice.length
    ? [broken('duplicate', items, 'One element for each thing', `Shown more than once: ${twice.join(', ')}`)]
    : []
}

/** Each element that matches `within` shows at most one state. A name such as `open` maps to the CSS that shows it. */
export async function checkOneState(
  frame: Frame,
  { within, states }: { within: string; states: Record<string, string> },
): Promise<QaCheckFinding[]> {
  const shown = await frame.locator(within).evaluateAll(
    (all, states) =>
      all.map((el) =>
        Object.entries(states)
          .filter(([, css]) => [...el.querySelectorAll(css)].some((state) => state.checkVisibility()))
          .map(([name]) => name),
      ),
    states,
  )
  const both = shown.find((names) => names.length > 1)
  return both ? [broken('contradiction', within, 'One state at a time', `Shown together: ${both.join(', ')}`)] : []
}

/** Nothing keeps saying that it is busy. */
export async function checkSettled(
  frame: Frame,
  { busy, limitMs = 10_000 }: { busy: string; limitMs?: number },
): Promise<QaCheckFinding[]> {
  const until = Date.now() + limitMs
  while (await visible(frame, busy).count()) {
    if (Date.now() > until)
      return [broken('stuck-busy', busy, `Loading ends within ${limitMs / 1000} seconds`, 'It is still loading')]
    await frame.waitForTimeout(100)
  }
  return []
}

/** What the user made or typed. `value` is compared with a field, and `text` with what is on screen. */
export type Kept = { what: string; selector: string } & ({ value: string } | { text: string })

/** It may take a moment to be drawn again, but it must come back. */
export async function checkKept(frame: Frame, kept: readonly Kept[], limitMs = 2000): Promise<QaCheckFinding[]> {
  const found: QaCheckFinding[] = []
  for (const { what, selector, ...wanted } of kept) {
    const until = Date.now() + limitMs
    const field = 'value' in wanted
    const expected = field ? wanted.value : wanted.text
    const read = () =>
      frame
        .locator(selector)
        .evaluateAll((all, value) => all.map((el) => (value ? (el as HTMLInputElement).value : el.textContent)), field)
    const holds = (all: (string | null)[]) =>
      all.some((value) => (field ? value === expected : value?.includes(expected)))
    let now = await read()
    while (!holds(now) && Date.now() < until) {
      await frame.waitForTimeout(50)
      now = await read()
    }
    if (!holds(now))
      found.push(
        broken('lost', `${what} ${selector}`, `Still there: ${JSON.stringify(expected.slice(0, 80))}`, describe(now)),
      )
  }
  return found
}

const describe = (values: (string | null)[]) =>
  values.length ? `Found ${JSON.stringify(values.map((value) => value?.slice(0, 80)))}` : 'The element is gone'
