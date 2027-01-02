import type { Browser, Frame, Page } from '@playwright/test'
import * as fc from 'fast-check'
import {
  checkAlive,
  checkKept,
  checkOneState,
  checkSettled,
  checkUnique,
  compose,
  fuzz,
  gestures,
  koreanText,
  perform,
  stressText,
  unleash,
  viewId,
  watchRuntime,
  type Attempt,
  type Gesture,
  type Kept,
  type QaCheckFinding,
} from '@pitter/qa-engine'
import { conclude, isFresh, shoot, stress, type StressView } from './conclude.js'
import { BUSY, CHAT, checkDemo, CRASHED, inNewPage, openDemo, PHONE, surface, TAB, view } from './demo.js'

const SEED = Number(process.env.PITTER_STRESS_SEED)
const LIMIT_MS = Number(process.env.PITTER_STRESS_SECONDS) * 1000

/** What one attempt does with an open page. It returns as soon as something is wrong. */
type Play<T> = (frame: Frame, input: T, steps: string[]) => Promise<QaCheckFinding[]>

/** Tries random sequences on one screen until the time is up. A known problem does not end the run. */
function monkey<T>(of: StressView, scenario: string, input: fc.Arbitrary<T>, play: Play<T>) {
  stress(of, async (_page, info, browser: Browser) => {
    const attempt = (value: T) =>
      inNewPage(browser, async (page: Page): Promise<Attempt> => {
        const runtime = watchRuntime(page)
        const frame = await openDemo(page, scenario, of.size)
        await frame.locator(CHAT).first().waitFor()
        const steps = [`Open the demo scenario ${scenario}`]
        const played = await play(frame, value, steps).catch((cause: unknown) => {
          throw new Error(`The run could not go on after:\n${steps.join('\n')}\n${cause}`, { cause })
        })
        const findings = [...played, ...runtime()].filter((finding) => isFresh(of, finding))
        if (findings.length) await shoot(page, of)
        return { findings, steps }
      })
    const { runs, failure } = await fuzz(input, attempt, {
      seed: SEED,
      path: process.env.PITTER_STRESS_PATH,
      limitMs: LIMIT_MS,
    })
    console.log(`${viewId(of)}: ${runs} sequences, seed ${SEED}`)
    const replay = failure && `Replay: PITTER_STRESS_SEED=${SEED} PITTER_STRESS_PATH=${failure.path} -g ${viewId(of)}`
    await conclude(info, of, failure?.findings ?? [], [...(failure?.steps ?? []), ...(replay ? [replay] : [])])
  })
}

const anything: Play<Gesture[]> = async (frame, all, steps) => {
  for (const gesture of all) {
    steps.push(await perform(frame, surface, gesture))
    const findings = await checkDemo(frame)
    if (findings.length) return findings
  }
  return checkSettled(frame, { busy: BUSY })
}
monkey(view('monkey-questions'), 'questions', gestures(15), anything)
monkey(view('monkey-queue'), 'queue', gestures(15), anything)
monkey(view('monkey-phone', PHONE), 'questions', gestures(15), anything)

// The second kind knows what each action should leave behind, so it can tell when something is lost.
type Action =
  | { do: 'connect'; server: 'c-dev' | 'c-prod'; times: number }
  | { do: 'show'; part: 'Terminal (SSH)' | 'Files (SFTP)'; times: number }
  | { do: 'tabs'; at: number[] }
  | { do: 'draft'; text: string; korean: boolean }
  | { do: 'ticket'; times: number }

const times = fc.constantFrom(1, 2, 3)
const kind = <K extends string>(name: K) => fc.constant(name)
const actions: fc.Arbitrary<Action[]> = fc.array(
  fc.oneof(
    fc.record({ do: kind('connect'), server: fc.constantFrom('c-dev' as const, 'c-prod' as const), times }),
    fc.record({
      do: kind('show'),
      part: fc.constantFrom('Terminal (SSH)' as const, 'Files (SFTP)' as const),
      times,
    }),
    fc.record({ do: kind('tabs'), at: fc.array(fc.nat(9), { minLength: 1, maxLength: 6 }) }),
    fc.record({ do: kind('draft'), text: stressText, korean: fc.constant(false) }),
    fc.record({ do: kind('draft'), text: koreanText, korean: fc.constant(true) }),
    fc.record({ do: kind('ticket'), times }),
  ),
  { maxLength: 15 },
)

const TICKET = '[data-ticket] > span:first-child'

async function connect(frame: Frame, server: string, times: number) {
  await frame.getByRole('button', { name: 'SSH', exact: true }).click()
  const row = frame.locator(`[data-connection="${server}"]`)
  await row.locator('.cn-open').click({ clickCount: times })
  const trust = frame.getByRole('button', { name: 'Trust and connect' })
  const passphrase = frame.getByRole('dialog').locator('input[type=password]')
  const open = row.locator('.cn-dot[data-state=open]')
  // Only the first connection asks.
  while (!(await open.isVisible())) {
    await trust.or(passphrase).or(open).first().waitFor()
    if (await trust.isVisible()) await trust.click()
    else if (await passphrase.isVisible()) await passphrase.fill('demo').then(() => passphrase.press('Enter'))
  }
}

/** Does one action the way a person would. Returns the text that must stay from now on. */
async function act(frame: Frame, action: Action, title: string): Promise<Kept | undefined> {
  const page = frame.page()
  switch (action.do) {
    case 'connect':
      return void (await connect(frame, action.server, action.times))
    case 'show': {
      const part = frame.getByRole('tab', { name: action.part }).filter({ visible: true })
      if (await part.count()) await part.first().click({ clickCount: action.times })
      return
    }
    case 'tabs': {
      const tabs = frame.locator(TAB)
      const count = await tabs.count()
      for (const at of action.at) await tabs.nth(at % count).click()
      return
    }
    case 'draft': {
      const id = await frame.locator('[data-tab][data-active=true]').getAttribute('data-tab')
      const selector = `[data-tab-panel="${id}"] textarea:not(.xterm-helper-textarea)`
      const field = frame.locator(selector)
      if (!(await field.count())) return
      await field.fill('')
      if (action.korean) {
        const cdp = await page.context().newCDPSession(page)
        await compose(cdp, action.text).finally(() => cdp.detach())
      } else await page.keyboard.insertText(action.text)
      // The field of a team room takes 16,000 characters and the browser drops the rest.
      const limit = await field.evaluate((el) => (el as HTMLTextAreaElement).maxLength)
      return { what: 'draft', selector, value: limit < 0 ? action.text : action.text.slice(0, limit) }
    }
    case 'ticket': {
      await frame.getByRole('button', { name: 'New ticket' }).click()
      const dialog = frame.getByRole('dialog', { name: 'New ticket' })
      await dialog.getByLabel('Title').fill(title)
      await dialog.getByRole('button', { name: 'Create ticket' }).click({ clickCount: action.times })
      await dialog.waitFor({ state: 'hidden' })
      return { what: 'ticket', selector: TICKET, text: title }
    }
  }
}

const everythingKept: Play<Action[]> = async (frame, all, steps) => {
  const showTickets = () => frame.getByRole('button', { name: 'Tickets', exact: true }).click()
  await showTickets()
  const kept = new Map<string, Kept>()
  for (const action of all) {
    steps.push(JSON.stringify(action))
    const left = await act(frame, action, `Stress ticket ${steps.length}`)
    if (left) kept.set('value' in left ? left.selector : left.text, left)
    // Connecting to a server replaces the list in the left panel.
    await showTickets()
    const findings = [
      ...(await checkAlive(frame, { root: '#root', crashed: CRASHED })),
      // Terminal and files of one server share a tab, so no name may come twice (#998).
      ...(await checkUnique(frame, { items: TAB })),
      ...(await checkUnique(frame, { items: TICKET })),
      ...(await checkOneState(frame, { within: '.rf-side', states: { failed: '.rf-error', loading: BUSY } })),
      // Tickets and drafts stay, whatever tab is open (#1005).
      ...(await checkKept(frame, [...kept.values()])),
    ]
    if (findings.length) return findings
  }
  return checkSettled(frame, { busy: BUSY })
}
monkey(view('monkey-kept'), 'queue', actions, everythingKept)

for (const [scenario, size] of [
  ['approval', undefined],
  ['stream', PHONE],
] as const) {
  const of = view(`monkey-gremlins-${scenario}`, size)
  stress(of, async (page, info) => {
    const runtime = watchRuntime(page)
    const frame = await openDemo(page, scenario, of.size)
    await frame.locator(CHAT).first().waitFor()
    await unleash(frame, { seed: SEED, actions: 1000, avoid: surface.avoid })
    const findings = [...(await checkDemo(frame)), ...(await checkSettled(frame, { busy: BUSY })), ...runtime()]
    await shoot(page, of)
    await conclude(info, of, findings, [
      `Open the demo scenario ${scenario}`,
      `Let gremlins.js act 1000 times. Replay: PITTER_STRESS_SEED=${SEED} -g ${viewId(of)}`,
    ])
  })
}
