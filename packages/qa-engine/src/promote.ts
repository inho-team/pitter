import type { CaptureStep } from '@pitter/protocol'
import axe from 'axe-core'
import type { QaBundle } from './bundle.js'
import { viewId, type QaFinding, type QaView } from './contract.js'
import { AXE_OPTIONS, LAYOUT } from './page-checks.js'
import { holdsPrivateText, mask, slug } from './private.js'
import { RUNTIME_RULES } from './runtime.js'

/** How to get back to a view. Only the app under test knows this, so the bundle does not hold it. */
export type Opening = { query: Record<string, string>; ready: string }
export type Promotion = { finding: QaFinding; view: QaView }

/** Finds what to promote. Refuses evidence that a test cannot be built on. */
export function findPromotion({ manifest, findings }: QaBundle, fingerprint: string): Promotion {
  if (manifest.layer === 'L4')
    throw new Error('A phone flow or an imported session has no steps to replay. Reproduce it in the demo first.')
  const finding = findings.find((one) => one.fingerprint === fingerprint)
  if (!finding) throw new Error(`No finding in this bundle has the fingerprint ${fingerprint}`)
  const view = manifest.views.find((one) => viewId(one) === finding.view)!
  if (view.result.state === 'failed')
    throw new Error(`${finding.view} failed, so its finding proves nothing: ${view.result.reason}`)
  if (finding.rule === 'screenshot')
    throw new Error('The baseline picture already guards this view. Update it as docs/qa-engine.md describes.')
  return { finding, view }
}

// A rule that axe does not run would give a test that always passes.
const AXE_RULES = axe
  .getRules(AXE_OPTIONS.runOnly)
  .filter(
    ({ ruleId, tags }) => !(ruleId in AXE_OPTIONS.rules) && !tags.some((tag) => /experimental|deprecated/.test(tag)),
  )
  .map(({ ruleId }) => ruleId)

type Check = { imports: string[]; before?: string; found: string }

/** The code that repeats the check behind a finding, or null when only a person can say what to assert. */
function checkOf({ category, rule }: QaFinding, size: string): Check | null {
  if (category === 'runtime' && (RUNTIME_RULES as readonly string[]).includes(rule))
    return {
      imports: ['checkPage', 'watchRuntime'],
      before: 'const runtime = watchRuntime(page)',
      found: `// Some errors only appear when the checks press Tab and Escape.
        await checkPage(frame, ${size})
        const found = runtime()`,
    }
  if (category === 'a11y' && rule === 'focus-trap')
    return { imports: ['checkFocusTrap'], found: 'const found = await checkFocusTrap(frame)' }
  if (category === 'a11y' && AXE_RULES.includes(rule))
    return { imports: ['checkAccessibility'], found: 'const found = await checkAccessibility(frame)' }
  if ([...LAYOUT].some(([name, layout]) => name === rule && layout.category === category))
    return { imports: ['checkLayout'], found: `const found = await checkLayout(frame, ${size})` }
  return null
}

const comment = (label: string, text: string) =>
  `${label}: ${mask(text)}`
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .filter((line) => line.trim())
    .map((line) => `// ${line.trimEnd().slice(0, 300)}`)
    .join('\n')

const strings = (step: CaptureStep) =>
  Object.values(step)
    .flat()
    .filter((value) => typeof value === 'string')

/**
 * Writes the test of one confirmed finding as unformatted source. A check the engine has gives a finished test. Any
 * other finding gives one that fails until a person writes its assertion.
 */
export function regressionTest({ finding, view }: Promotion, opening: Opening, issue: { number: number; url: string }) {
  for (const text of [...view.steps.flatMap(strings), ...Object.values(opening.query)])
    if (holdsPrivateText(text))
      throw new Error(`A step holds a personal value or a secret. Record it again with a placeholder: ${mask(text)}`)

  const check = checkOf(finding, JSON.stringify(view.size))
  const open = `await openView(page, ${JSON.stringify({ ...opening, size: view.size, steps: view.steps })})`
  const about = [
    `// ${issue.url}`,
    comment('Found at', finding.where),
    ...(check ? [] : finding.steps.map((step, at) => comment(`Step ${at + 1}`, step))),
    comment('Expected', finding.expected),
    comment('Actual', finding.actual),
  ].join('\n')
  const title = `#${issue.number}: ${mask(finding.rule)} in ${finding.view}`
  const body = check
    ? `${check.before ?? ''}
      const { frame } = ${open}
      ${check.found}
      expect(found.filter(({ rule }) => rule === ${JSON.stringify(finding.rule)})).toEqual([])`
    : `${open}
      // Replace this line with an assertion on the \`frame\` that openView returns. It must fail while the defect exists.
      throw new Error('Unfinished: nobody has written what this test asserts')`

  return {
    file: `${issue.number}-${slug(finding.rule, 'finding')}-${finding.view}${check ? '' : `-${finding.fingerprint.slice(0, 8)}`}.pw.ts`,
    finished: check !== null,
    source: `import { ${check ? 'expect, ' : ''}test } from '@playwright/test'${
      check ? `\nimport { ${check.imports.join(', ')} } from '@pitter/qa-engine'` : ''
    }
      import { openView } from '../open-view.js'

      ${about}
      test(${JSON.stringify(title)}, async ({ page }) => {
        ${body}
      })
    `,
  }
}
