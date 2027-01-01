import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import {
  PERSONAS,
  readBundle,
  runPersona,
  scriptedDriver,
  type AppGoal,
  type Persona,
  type PersonaDriver,
} from '@pitter/qa-engine'

// Proves on small pages that the harness applies the limits of a persona. No model takes part.

const SITE = 'http://qa.test'
const calm = { saw: 'The page', asExpected: true, frustration: 0, comment: '' }
const say = (next: object) => ({ last: calm, next })
const finish = say({ do: 'finish', summary: 'Done' })
const expecting = { expect: 'Something happens' }

const persona = (id: string, o: Partial<Persona> = {}): Persona => ({ ...PERSONAS.find((p) => p.id === id)!, ...o })

const html = (body: string) =>
  `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Orders</title>
  <style>button { min-height: 32px; min-width: 32px } body { background: #fff; color: #111 }</style><body>${body}</body></html>`

/** A page of its own as the app under check. `probe` runs once it is open. */
const goal = (body: string, probe: (page: Page) => Promise<unknown> = async () => {}): AppGoal => ({
  id: 'try-page',
  wish: '저장하고 싶어요.',
  open: async (page) => {
    await page.route(`${SITE}/**`, (route) => route.fulfill({ contentType: 'text/html', body: html(body) }))
    await page.goto(`${SITE}/hidden-path?scenario=hidden-scenario`)
    await probe(page)
    return page.mainFrame()
  },
  reached: async (frame) => (await frame.locator('#saved').count()) > 0,
})

const SAVE = `<button id="save-order" onclick="document.body.append(Object.assign(document.createElement('p'), { id: 'saved', textContent: 'Saved' }))">Save</button>`

test.use({ trace: 'off' })

test.describe('persona harness', () => {
  let dir: string
  const play = async (
    browser: Parameters<typeof runPersona>[0]['browser'],
    who: Persona,
    app: AppGoal,
    driver: PersonaDriver,
  ) => {
    const target = { url: `${SITE}/`, commit: '9ac23a042', appVersion: '0.6.6' }
    const [run] = await runPersona({ browser, persona: who, goals: [app], driver, dir, target })
    return run!.session
  }
  test.beforeEach(() => {
    dir = test.info().outputPath('bundle')
  })

  test('plays a goal and leaves a complete bundle', async ({ browser }) => {
    const annoyed = { saw: 'Saved', asExpected: false, frustration: 1, comment: 'It is not clear where it went.' }
    const { driver, turns } = scriptedDriver([
      say({ do: 'click', ref: 1, ...expecting }),
      { last: annoyed, next: { do: 'finish', summary: 'Done' } },
    ])
    const body = `${SAVE}<button style="position:absolute;top:3000px">Far below</button><input type="password" aria-label="Code" value="hunter2"><script>console.error('Broken')</script>`
    const session = await play(browser, persona('newbie_ko'), goal(body), driver)
    expect(session.ending).toEqual({ how: 'finished', summary: 'Done' })
    expect(session.reachedAt).toBe(1)

    expect(turns[0]!.screen.elements.split('\n')).toEqual([
      '[1] button "Save"',
      '[2] textbox "Code" containing hidden characters',
    ])
    const words = JSON.stringify(turns.map(({ screen: { elements }, ...rest }) => ({ ...rest, elements })))
    for (const clue of ['hidden-path', 'hidden-scenario', 'qa.test', 'save-order', 'try-page', 'hunter2', '#saved'])
      expect(words).not.toContain(clue)

    const { manifest, findings } = await readBundle(dir)
    expect(manifest.layer).toBe('L3')
    expect(manifest.views).toMatchObject([
      { screen: 'try-page', result: { state: 'checked' }, trace: 'traces/try-page-1440x900-light-ko.zip' },
    ])
    expect(findings.map(({ category, rule, where }) => `${category} ${rule} ${where}`)).toEqual([
      'ux friction item "Save"',
      'runtime console-error Broken',
    ])
    for (const { shots } of findings) expect(shots.length).toBeGreaterThan(0)
    expect(await readFile(`${dir}/friction-log.md`, 'utf8')).toContain('It is not clear where it went.')
  })

  test('a click by a keyboard persona is refused twice and fails the view', async ({ browser }) => {
    const click = say({ do: 'click', ref: 1, ...expecting })
    const { driver, turns } = scriptedDriver([click, click])
    const session = await play(browser, persona('a11y_large'), goal(SAVE), driver)
    expect(session.ending.how).toBe('failed')
    expect(session.reachedAt).toBeUndefined()
    expect(turns[0]!.screen.elements).toBe('button "Save"')
    expect((await readBundle(dir)).manifest.views[0]!.result.state).toBe('failed')
  })

  test('a keyboard persona reaches the goal with keys, and the last screen is measured', async ({ browser }) => {
    const { driver, turns } = scriptedDriver([
      say({ do: 'press', key: 'Tab', times: 1, ...expecting }),
      say({ do: 'press', key: 'Enter', times: 1, ...expecting }),
      finish,
    ])
    const dim = '<p id="dim" style="background:#1c2333;color:#252b3a">Hardly readable</p>'
    const session = await play(browser, persona('a11y_large'), goal(SAVE + dim), driver)
    expect((await readBundle(dir)).findings).toMatchObject([
      { category: 'a11y', rule: 'color-contrast', where: '#dim', shots: ['shots/try-page-960x600-dark-ko.02.png'] },
    ])
    expect(turns[1]!.latest.result).toContain('The focus went to: "Save".')
    expect(session.reachedAt).toBe(2)
  })

  test('a persona hears the visible name of a focused field', async ({ browser }) => {
    const { driver, turns } = scriptedDriver([say({ do: 'press', key: 'Tab', times: 3, ...expecting }), finish])
    const fields = `<label id="title">Title <input aria-labelledby="title"></label><label>Tag <input></label><input>`
    await play(browser, persona('a11y_large'), goal(fields), driver)
    expect(turns[1]!.latest.result).toBe('The focus went to: "Title", "Tag", "another item".')
  })

  test('a complaint after a click and one after a key name the same place', async ({ browser }) => {
    const upset = { ...calm, asExpected: false, comment: 'Nothing was saved.' }
    const places = async (who: Persona, ...moves: object[]) => {
      const { driver } = scriptedDriver([...moves.map(say), { last: upset, next: { do: 'finish', summary: 'Done' } }])
      const { steps } = await play(browser, who, goal(SAVE), driver)
      return steps.at(-1)!.where
    }
    const press = (key: string) => ({ do: 'press', key, times: 1, ...expecting })
    expect([
      await places(persona('newbie_ko'), { do: 'click', ref: 1, ...expecting }),
      await places(persona('a11y_large'), press('Tab'), press('Enter')),
    ]).toEqual(['item "Save"', 'item "Save"'])
  })

  test('zoom enlarges text sized in pixels and leaves less room for the page', async ({ browser }) => {
    let page: { width: number; ratio: number } | undefined
    const probe = async (opened: Page) => {
      page = await opened.evaluate(() => ({ width: innerWidth, ratio: devicePixelRatio }))
    }
    const { driver, turns } = scriptedDriver([finish])
    await play(browser, persona('a11y_large'), goal(SAVE, probe), driver)
    expect(page).toEqual({ width: 960, ratio: 1.5 })
    // The picture still has the pixels of the whole window. A PNG stores its width at byte 16.
    expect(turns[0]!.screen.picture.readUInt32BE(16)).toBe(1440)
  })

  test('a phone persona has a small touch screen, and its taps arrive as touch', async ({ browser }) => {
    const body = `<button onpointerdown="this.textContent = event.pointerType + ' ' + innerWidth">Try</button>`
    const { driver, turns } = scriptedDriver([say({ do: 'click', ref: 1, ...expecting }), finish])
    const { network: _, ...fast } = persona('mobile_3g')
    await play(browser, fast, goal(body), driver)
    expect(turns[1]!.screen.elements).toBe('[1] button "touch 390" (focused)')
  })

  test('slow 3G delays requests', async ({ browser }) => {
    let took = 0
    const probe = async (page: Page) => {
      // Only a real answer passes the network limit. A routed one does not.
      const from = Date.now()
      await page.goto(process.env.PITTER_DEMO_URL!, { waitUntil: 'commit' })
      took = Date.now() - from
      await page.goto('about:blank')
    }
    const who = persona('mobile_3g')
    await play(browser, who, goal('', probe), scriptedDriver([finish]).driver)
    expect(took).toBeGreaterThanOrEqual(who.network!.latencyMs)
  })

  test('typos are made by the harness, shown on the screen and kept in the record', async ({ browser }) => {
    const text = 'please save my order'
    const { driver, turns } = scriptedDriver([say({ do: 'type', ref: 1, text, clear: false, ...expecting }), finish])
    const who = persona('newbie_ko', { typoRate: 0.4 })
    const session = await play(browser, who, goal('<input aria-label="Order">'), driver)
    const { mistyped } = session.steps[1]!
    expect(mistyped).toBeTruthy()
    expect(mistyped).not.toBe(text)
    expect(turns[1]!.screen.elements).toContain(JSON.stringify(mistyped!.trim().replace(/\s+/g, ' ')))
    // The persona is told what it meant to type. It has to notice the rest on the screen.
    expect(turns[1]!.latest.did).toContain(text)
  })

  test('a covered button is named as covered, and the click hits what lies on top', async ({ browser }) => {
    const cover = `<div onclick="this.textContent = 'Cover hit'" style="position:fixed;inset:0;background:#fff8">Cover</div>`
    const { driver, turns } = scriptedDriver([say({ do: 'click', ref: 1, ...expecting }), finish])
    const session = await play(browser, persona('newbie_ko'), goal(SAVE + cover), driver)
    expect(turns[0]!.screen.elements).toContain('[1] button "Save" (behind something else)')
    expect(turns[1]!.screen.elements).toContain('Cover hit')
    expect(session.reachedAt).toBeUndefined()
  })

  test('an app that does not open fails the view instead of the run', async ({ browser }) => {
    const broken = { ...goal(''), open: () => Promise.reject(new Error('No answer')) }
    const session = await play(browser, persona('newbie_ko'), broken, scriptedDriver([]).driver)
    expect(session.ending).toEqual({ how: 'failed', reason: 'The app did not open: No answer' })
    expect((await readBundle(dir)).manifest.views[0]!.result.state).toBe('failed')
  })
})
