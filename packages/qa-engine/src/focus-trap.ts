import type { Frame } from '@playwright/test'
import type { QaCheckFinding } from './contract.js'

const TABS_MAX = 200
/** A date field takes a few presses to cross, so staying inside for this many more is what counts as stuck. */
const EXTRA_TABS = 10

/** Returns the place of the focused element in the order of first visits, or null when the focus left the page. */
function visit(seen: Element[]): number | null {
  if (!document.hasFocus()) return null
  let el = document.activeElement
  for (;;) {
    const inner =
      el?.shadowRoot?.activeElement ?? (el instanceof HTMLIFrameElement ? el.contentDocument?.activeElement : null)
    if (!inner) break
    el = inner
  }
  // Presses inside a frame from another site cannot be told apart.
  if (!el || el === el.ownerDocument.body || el === document.documentElement || el.localName === 'iframe') return null
  if (!seen.includes(el)) seen.push(el)
  return seen.indexOf(el)
}

/** Without a focused element, Tab must start at the top of the document and not where the last click landed. */
function rewind() {
  if (document.activeElement && document.activeElement !== document.body) return
  document.body.tabIndex = -1
  document.body.focus({ preventScroll: true })
  document.body.removeAttribute('tabindex')
}

/** One more stop after everything else. Only a focus that can reach the end of the page gets there. */
function addEnd(): Element {
  const end = document.createElement('button')
  end.style.cssText = 'position:fixed;opacity:0'
  document.body.append(end)
  return end
}

const names = ({ seen, from, count }: { seen: Element[]; from: number; count: number }) =>
  seen
    .slice(from, Math.min(from + 5, count))
    .map((el) => el.localName + (el.id ? `#${el.id}` : [...el.classList].map((name) => `.${name}`).join('')))
    .join(', ')

/**
 * Presses Tab until the focus leaves the page. Coming back to an element first means a loop, which is allowed only if
 * Escape opens it, as in a dialog, or if it is the whole page: a desktop window has no address bar to leave to, so Tab
 * starts over. Run it last, because Escape can close what is on screen.
 */
export async function checkFocusTrap(frame: Frame): Promise<QaCheckFinding[]> {
  const page = frame.page()
  const seen = await frame.evaluateHandle((): Element[] => [])
  // Some traps pull the focus back a moment after it left, so a focus that got away is looked at twice.
  const tab = async () => {
    await page.keyboard.press('Tab')
    const at = await frame.evaluate(visit, seen)
    if (at !== null) return at
    await page.waitForTimeout(50)
    return frame.evaluate(visit, seen)
  }

  await frame.evaluate(rewind)
  let from: number | null = null
  let count = 0
  for (; count < TABS_MAX; count++) {
    from = await tab()
    if (from === null) return []
    if (from < count) break
  }
  if (from === null || from >= count) return []

  const [first, last] = [from, count]
  const outside = (at: number | null) => at === null || at < first || at >= last
  await page.keyboard.press('Escape')
  const end = await frame.evaluateHandle(addEnd)
  try {
    for (let n = 0; n < count - from + EXTRA_TABS; n++) {
      if (!outside(await tab())) continue
      await page.waitForTimeout(50)
      if (outside(await frame.evaluate(visit, seen))) return []
    }
  } finally {
    await end.evaluate((el) => el.remove())
  }
  return [
    {
      severity: 'P1',
      category: 'a11y',
      rule: 'focus-trap',
      where: await frame.evaluate(names, { seen, from, count }),
      expected: 'Tab or Escape moves the focus on',
      actual: `Tab goes around ${count - from} element(s) and Escape does not help`,
    },
  ]
}
