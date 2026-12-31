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

const names = ({ seen, from }: { seen: Element[]; from: number }) =>
  seen
    .slice(from, from + 5)
    .map((el) => el.localName + (el.id ? `#${el.id}` : [...el.classList].map((name) => `.${name}`).join('')))
    .join(', ')

/**
 * Presses Tab until the focus leaves the page. Coming back to an element first means a loop, which is allowed only if
 * Escape opens it, as in a dialog. Run it last, because Escape can close what is on screen.
 */
export async function checkFocusTrap(frame: Frame): Promise<QaCheckFinding[]> {
  const page = frame.page()
  const seen = await frame.evaluateHandle((): Element[] => [])
  const tab = async () => {
    await page.keyboard.press('Tab')
    const at = await frame.evaluate(visit, seen)
    if (at !== null) return at
    // Some traps pull the focus back a moment after it left.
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

  await page.keyboard.press('Escape')
  for (let n = 0; n < count - from + EXTRA_TABS; n++) {
    const at = await tab()
    if (at === null || at < from || at >= count) return []
  }
  return [
    {
      severity: 'P1',
      category: 'a11y',
      rule: 'focus-trap',
      where: await frame.evaluate(names, { seen, from }),
      expected: 'Tab or Escape moves the focus on',
      actual: `Tab goes around ${count - from} element(s) and Escape does not help`,
    },
  ]
}
