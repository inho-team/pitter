import { expect, test, type Page } from '@playwright/test'
import { checkPage, runStep, watchRuntime } from '@pitter/qa-engine'

// Proves that the gate reports real faults. Each page has one fault, and the exact list shows nothing else is reported.

const SITE = 'http://qa.test'
const SIZE = { width: 1440, height: 900 }
const PLAIN = '<h1>Orders</h1><p>Two orders are waiting.</p><button>Refresh</button><a href="#all">All orders</a>'
/** Keeps Tab inside #box. */
const LOOP = `<div id="box"><button id="first">Yes</button><button id="second">No</button></div><script>
  const box = document.getElementById('box'), [first, second] = box.children
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return
    e.preventDefault()
    ;(e.target === first ? second : first).focus()
  })
</script>`

const faults: Record<string, { body: string; reported: string[] }> = {
  'nothing on a correct page': { body: '', reported: [] },
  'dark text on a dark background': {
    body: '<p id="dim" style="background:#1c2333;color:#252b3a">Hardly readable</p>',
    reported: ['color-contrast #dim'],
  },
  'a button without a name': {
    body: '<button id="bare"><svg width="24" height="24"></svg></button>',
    reported: ['button-name #bare'],
  },
  'a focus trap': { body: LOOP, reported: ['focus-trap button#first, button#second'] },
  'a focus trap that pulls the focus back later': {
    body: `<input id="greedy" aria-label="Name"><script>
      const greedy = document.getElementById('greedy')
      greedy.onblur = () => setTimeout(() => greedy.focus())
    </script>`,
    reported: ['focus-trap input#greedy'],
  },
  'nothing for a dialog that Escape closes': {
    body: `${LOOP}<script>addEventListener('keydown', (e) => e.key === 'Escape' && box.remove())</script>`,
    reported: [],
  },
  'nothing for a date field, which takes several Tab presses': {
    body: '<label>Date <input type="date"></label>',
    reported: [],
  },
  'an error in the console': {
    body: `<script>console.error('Saving failed after 31 ms')</script>`,
    reported: ['console-error Saving failed after # ms'],
  },
  'a thrown error': {
    body: `<script>setTimeout(() => { throw new Error('No order 12') })</script>`,
    reported: ['uncaught-error No order #'],
  },
  'an unhandled rejection': {
    body: `<script>Promise.reject(new Error('No connection'))</script>`,
    reported: ['uncaught-error No connection'],
  },
  'a 500 response': {
    body: `<script>fetch('/orders?page=2')</script>`,
    reported: ['failed-response 500 GET /orders'],
  },
}

const html = (body: string) =>
  `<!doctype html><html lang="en"><title>Orders</title><style>button { min-height: 32px; min-width: 32px }</style>
  <body style="background:#fff;color:#111">${body}</body></html>`

/** Opens the page alone, or in a frame with controls around it as the demo shell does. */
async function open(page: Page, place: 'page' | 'frame', body: string) {
  const pages: Record<string, string> = {
    '/app': html(PLAIN + body),
    '/shell': html(
      '<button>Before</button><iframe title="App" src="/app" width="1440" height="900"></iframe><button>After</button>',
    ),
  }
  await page.route(`${SITE}/**`, (route) => {
    const found = pages[new URL(route.request().url()).pathname]
    return route.fulfill(found ? { contentType: 'text/html', body: found } : { status: 500 })
  })
  if (place === 'page') await page.setViewportSize(SIZE)
  await page.goto(`${SITE}/${place === 'page' ? 'app' : 'shell'}`)
  return page.frame({ url: `${SITE}/app` })!
}

for (const place of ['page', 'frame'] as const)
  for (const [name, { body, reported }] of Object.entries(faults))
    test(`in a ${place}, reports ${name}`, async ({ page }) => {
      const runtime = watchRuntime(page)
      const frame = await open(page, place, body)
      const found = [...(await checkPage(frame, SIZE)), ...runtime()]
      expect(found.map(({ rule, where }) => `${rule} ${where}`)).toEqual(reported)
    })

test('an address on the allowlist may fail', async ({ page }) => {
  const runtime = watchRuntime(page, [/\/orders/])
  await open(page, 'page', faults['a 500 response']!.body)
  await page.waitForLoadState('networkidle')
  expect(runtime()).toEqual([])
})

test('the driver reaches a state by steps and refuses what it does not know', async ({ page }) => {
  const frame = await open(
    page,
    'frame',
    `<label>Name <input id="name"></label><script>
      document.getElementById('name').onchange = (e) => document.body.append('Saved ' + e.target.value)
    </script>`,
  )
  await runStep(frame, { do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'Order' })
  await runStep(frame, { do: 'press', keys: 'Tab' })
  await runStep(frame, { do: 'waitForText', text: 'Saved Order' })
  await expect(runStep(frame, { do: 'screenshot' })).rejects.toThrow('cannot run this step: screenshot')
  await expect(runStep(frame, { do: 'click', target: '#name' })).rejects.toThrow('Unknown target')
})
