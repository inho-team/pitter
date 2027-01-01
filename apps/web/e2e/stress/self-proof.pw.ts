import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  checkAlive,
  checkBudget,
  checkKept,
  checkOneState,
  checkSettled,
  checkUnique,
  fuzz,
  gestures,
  measureFrames,
  perform,
  readVitals,
  watchRuntime,
  watchVitals,
  type Attempt,
  type Gesture,
  type Surface,
} from '@pitter/qa-engine'
import { inNewPage } from './demo.js'

// Proves that the stress checks report real faults. Each page has one fault, and a correct page has none.

const SITE = 'http://stress.test/'
const surface: Surface = { controls: 'button', fields: 'textarea', tabs: '[role=tab]', avoid: '' }

/** Tabs that keep a draft and a button that loads for a moment. `fault` replaces one part of the behaviour. */
const html = (fault: string) => `<!doctype html><title>Orders</title><style>
  #root { height: 600px; background: #eee } button { width: 90px; height: 30px } [hidden] { display: none }
</style><div id="root">
  <div id="tabs"><button role="tab" data-tab="a">Orders</button><button role="tab" data-tab="b">Notes</button></div>
  <div><button id="load">Load</button><button id="open">Open help</button></div>
  <p id="busy" hidden>Loading</p><p id="failed" hidden>Not loaded</p>
  <textarea aria-label="Draft"></textarea>
</div><script>
  const $ = (id) => document.getElementById(id)
  const draft = document.querySelector('textarea')
  const spin = (ms) => { for (const end = performance.now() + ms; performance.now() < end;); }
  const drafts = {}
  let shown = 'a'
  const app = {
    keep: () => { drafts[shown] = draft.value },
    loading: () => {},
    loaded: () => { $('busy').hidden = true },
    canOpen: () => !document.querySelector('[data-tab=help]'),
  }
  ${fault}
  $('tabs').onclick = ({ target: { dataset: { tab } } }) => {
    if (!tab) return
    app.keep()
    shown = tab
    draft.value = drafts[shown] ?? ''
  }
  $('load').onclick = (e) => {
    $('busy').hidden = false
    app.loading(e)
    setTimeout(() => app.loaded(), 30)
  }
  $('open').onclick = () => {
    if (app.canOpen()) $('tabs').insertAdjacentHTML('beforeend', '<button role="tab" data-tab="help">Help</button>')
  }
</script>`

async function open(page: Page, fault: string) {
  await page.route(`${SITE}**`, (route) => route.fulfill({ contentType: 'text/html', body: html(fault) }))
  await page.goto(SITE)
  return page.mainFrame()
}

const attempt = (browser: Browser, fault: string) => (all: Gesture[]) =>
  inNewPage(browser, async (page): Promise<Attempt> => {
    const runtime = watchRuntime(page)
    const frame = await open(page, fault)
    const steps: string[] = []
    for (const gesture of all) {
      steps.push(await perform(frame, surface, gesture))
      const alive = await checkAlive(frame, { root: '#root', limitMs: 1000 })
      if (alive.length) return { findings: alive, steps }
      const findings = [
        ...(await checkUnique(frame, { items: '[data-tab]', key: 'data-tab' })),
        ...(await checkOneState(frame, { within: '#root', states: { loading: '#busy', failed: '#failed' } })),
      ]
      if (findings.length) return { findings, steps }
    }
    return { findings: [...(await checkSettled(frame, { busy: '#busy', limitMs: 500 })), ...runtime()], steps }
  })

const faults: Record<string, { fault: string; rule: string; step: RegExp }> = {
  'a crash on double click': {
    fault: `app.loading = ({ detail }) => { if (detail === 2) throw new Error('Closed twice') }`,
    rule: 'uncaught-error',
    step: /^Click button "Load" \d times quickly$/,
  },
  'a tab that opens twice': {
    fault: 'app.canOpen = () => true',
    rule: 'duplicate',
    step: /^Click button "Open help"/,
  },
  'a page that stops answering': {
    fault: 'app.loading = () => spin(1500)',
    rule: 'frozen',
    step: /^Click button "Load"/,
  },
  'an app that disappears': {
    fault: `app.loading = () => $('root').replaceChildren()`,
    rule: 'unmounted',
    step: /^Click button "Load"/,
  },
  'loading that never ends': {
    fault: 'app.loaded = () => {}',
    rule: 'stuck-busy',
    step: /^Click button "Load"/,
  },
  'two states that contradict each other': {
    fault: `app.loaded = () => {}; app.loading = () => { $('failed').hidden = false }`,
    rule: 'contradiction',
    step: /^Click button "Load"/,
  },
}
for (const [name, { fault, rule, step }] of Object.entries(faults))
  test(`random gestures find ${name} and shorten it to the cause`, async ({ browser }) => {
    test.setTimeout(120_000)
    const { failure } = await fuzz(gestures(8), attempt(browser, fault), { seed: 1, limitMs: 60_000 })
    expect(failure?.findings.map((finding) => finding.rule)).toEqual([rule])
    // One gesture is enough, except that two single clicks are as short as a double click.
    expect(failure!.steps.length).toBeLessThanOrEqual(2)
    for (const taken of failure!.steps) expect(taken).toMatch(step)

    const { path } = failure!
    const again = await fuzz(gestures(8), attempt(browser, fault), { seed: 1, path, limitMs: 60_000 })
    expect(again.failure?.steps).toEqual(failure!.steps)
  })

test('random gestures find nothing on a correct page', async ({ browser }) => {
  const { runs, failure } = await fuzz(gestures(8), attempt(browser, ''), { seed: 1, limitMs: 10_000 })
  expect(failure).toBeUndefined()
  expect(runs).toBeGreaterThan(5)
})

test('keys reach the app in the frame, never the page around it', async ({ page }) => {
  await page.setContent(`<button onclick="document.title = 'Left'">Next example</button><iframe></iframe>`)
  const frame = page.frames()[1]!
  await frame.setContent(html(''))
  const focused = () => frame.evaluate(() => document.hasFocus() && document.activeElement?.textContent)
  await perform(frame, surface, { do: 'press', keys: 'Tab' })
  expect(await focused()).toBe('Orders')
  await perform(frame, surface, { do: 'press', keys: 'Enter' })
  // Going back past the first element leaves the frame. The next key must return to it.
  await perform(frame, surface, { do: 'press', keys: 'Shift+Tab' })
  await perform(frame, surface, { do: 'press', keys: 'Enter' })
  expect(await page.title()).toBe('')
  expect(await focused()).not.toBe(false)
})

const drafts = {
  'a draft that a tab switch clears': { fault: 'app.keep = () => {}', reported: ['lost'] },
  'nothing when the draft comes back': { fault: '', reported: [] },
}
for (const [name, { fault, reported }] of Object.entries(drafts))
  test(`the check for kept text reports ${name}`, async ({ page }) => {
    const frame = await open(page, fault)
    await page.getByLabel('Draft').fill('Call the supplier')
    await page.getByRole('tab', { name: 'Notes' }).click()
    await page.getByRole('tab', { name: 'Orders' }).click()
    const kept = [{ what: 'draft', selector: 'textarea', value: 'Call the supplier' }]
    expect((await checkKept(frame, kept, 200)).map(({ rule }) => rule)).toEqual(reported)
  })

const slowness = {
  'nothing on a correct page': { fault: '', over: [] },
  'work that blocks a click': { fault: 'app.loading = () => spin(400)', over: ['inp', 'longestTask'] },
  'content that jumps after loading': {
    fault: `setTimeout(() => { $('root').style.marginTop = '400px' }, 100)`,
    over: ['cls'],
  },
}
for (const [name, { fault, over }] of Object.entries(slowness))
  test(`the budget reports ${name}`, async ({ page }) => {
    await watchVitals(page)
    const frame = await open(page, fault)
    // Input at the time of the jump would excuse it.
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: 'Load' }).click()
    await page.waitForTimeout(500)
    const budget = { inp: 200, longestTask: 200, cls: 0.1 }
    expect(checkBudget(await readVitals(frame), budget, 'page').map(({ rule }) => rule)).toEqual(over)
  })

test('frames that a slow handler skips are counted', async ({ page }) => {
  const frame = await open(page, '')
  const smooth = await measureFrames(frame, () => page.waitForTimeout(500))
  const jumpy = await measureFrames(frame, async () => {
    for (let n = 0; n < 3; n++) {
      await frame.evaluate(() => {
        for (const end = performance.now() + 150; performance.now() < end;);
      })
      await page.waitForTimeout(100)
    }
  })
  expect(jumpy.longestFrame).toBeGreaterThan(120)
  expect(jumpy.dropped).toBeGreaterThan(smooth.dropped! + 20)
})
