import type { Frame, Locator } from '@playwright/test'
import { parseTarget } from '@pitter/browser'
import type { CaptureStep } from '@pitter/protocol'

/** Names match exactly, as they do for the browser command. */
function locate(frame: Frame, written: string): Locator {
  const target = parseTarget(written)
  switch (target.by) {
    case 'role': {
      const role = target.role as Parameters<Frame['getByRole']>[0]
      return frame.getByRole(role, target.name === undefined ? {} : { name: target.name, exact: true })
    }
    case 'css':
      return frame.locator(`css=${target.css}`)
    case 'text':
      return frame.getByText(target.text, { exact: true })
    case 'ref':
      throw new Error(`${written} only exists in a live browser session. Name the element in another way.`)
  }
}

const appear = (found: Locator, { gone, timeout }: { gone?: boolean | undefined; timeout?: number | undefined }) =>
  found
    .filter({ visible: true })
    .first()
    .waitFor({ state: gone ? 'hidden' : 'visible', timeout })

export async function runStep(frame: Frame, step: CaptureStep): Promise<void> {
  const { keyboard, mouse } = frame.page()
  switch (step.do) {
    case 'click':
      return locate(frame, step.target).click({ button: step.button, clickCount: step.count, timeout: step.timeout })
    case 'hover':
      return locate(frame, step.target).hover({ timeout: step.timeout })
    case 'fill':
      return locate(frame, step.target).fill(step.text, { timeout: step.timeout })
    case 'press':
      if (!step.target) return keyboard.press(step.keys)
      return locate(frame, step.target).press(step.keys, { timeout: step.timeout })
    case 'select':
      await locate(frame, step.target).selectOption(step.values, { timeout: step.timeout })
      return
    case 'scroll':
      if (step.target) await locate(frame, step.target).hover({ timeout: step.timeout })
      return mouse.wheel(step.dx ?? 0, step.dy ?? 0)
    case 'drag':
      return locate(frame, step.from).dragTo(locate(frame, step.to), { timeout: step.timeout })
    case 'waitForText':
      return appear(frame.getByText(step.text), step)
    case 'waitForSelector':
      return appear(locate(frame, step.target), step)
    default:
      throw new Error(`The QA driver cannot run this step: ${step.do}`)
  }
}

/** One readable line for a finding, such as `click loc=role:button[name=Save]`. */
export const describeStep = ({ do: action, ...rest }: CaptureStep) =>
  [action, ...Object.values(rest).map((value) => (typeof value === 'string' ? value : JSON.stringify(value)))].join(' ')
