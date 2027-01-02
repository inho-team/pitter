import type { Frame } from '@playwright/test'
import { measurePage, type Probe } from '@pitter/browser'
import { judge } from '@pitter/design'
import type { DesignRule, DesignSize } from '@pitter/protocol'
import axe, { type AxeResults, type RunOptions } from 'axe-core'
import type { QaCheckFinding } from './contract.js'
import { checkFocusTrap } from './focus-trap.js'

export const AXE_OPTIONS = {
  runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
  // The layout check owns target size. Two checks would report one small button twice.
  rules: { 'target-size': { enabled: false } },
  resultTypes: ['violations'],
} satisfies RunOptions
const AXE_SEVERITY = { critical: 'P1', serious: 'P1', moderate: 'P2', minor: 'P3' } as const

/** Labels, names, roles and contrast. */
export async function checkAccessibility(frame: Frame): Promise<QaCheckFinding[]> {
  await frame.evaluate(axe.source)
  const { violations } = await frame.evaluate<AxeResults>(`axe.run(document, ${JSON.stringify(AXE_OPTIONS)})`)
  return violations.flatMap(({ id, help, nodes }) =>
    nodes.map((node) => ({
      severity: AXE_SEVERITY[node.impact ?? 'serious'],
      category: 'a11y' as const,
      rule: id,
      where: node.target.flat().join(' '),
      expected: help,
      actual: node.failureSummary ?? 'The rule failed',
    })),
  )
}

// Contrast stays with axe, which leaves text alone when it cannot tell what is behind it.
export const LAYOUT = new Map<DesignRule, Pick<QaCheckFinding, 'category' | 'expected'>>([
  ['overflow', { category: 'visual', expected: 'The page fits the window' }],
  ['clip', { category: 'visual', expected: 'Text shows in full, with an ellipsis or by scrolling' }],
  ['target', { category: 'a11y', expected: 'At least 24×24px, or enough space around it' }],
  ['focus', { category: 'a11y', expected: 'A visible change on keyboard focus' }],
])
const LAYOUT_SEVERITY = { error: 'P1', warn: 'P2', note: 'P3' } as const

/** Overflow, cut text, target size and visible focus. Presses Tab, then puts the focus back. */
export async function checkLayout(frame: Frame, size: DesignSize): Promise<QaCheckFinding[]> {
  const page = frame.page()
  const raw: Pick<Probe, 'evaluate' | 'media'> = {
    evaluate: (code) => frame.evaluate(code),
    media: () => page.emulateMedia({ reducedMotion: 'reduce' }),
  }
  const measured = await measurePage(
    {
      ...raw,
      tab: (back) => page.keyboard.press(back ? 'Shift+Tab' : 'Tab'),
      pause: (ms) => page.waitForTimeout(ms),
      cleanup: (undo) => undo(raw),
      gone: () => false,
    },
    size,
    true,
  )
  return judge(measured, { rules: [...LAYOUT.keys()], palette: null }).findings.map((finding) => ({
    ...LAYOUT.get(finding.rule)!,
    severity: LAYOUT_SEVERITY[finding.level],
    rule: finding.rule,
    where: finding.selector,
    actual: `${finding.message}: ${finding.value}`,
  }))
}

/** Every check of one settled screen. The focus trap check comes last because it presses Escape. */
export const checkPage = async (frame: Frame, size: DesignSize): Promise<QaCheckFinding[]> => [
  ...(await checkAccessibility(frame)),
  ...(await checkLayout(frame, size)),
  ...(await checkFocusTrap(frame)),
]
