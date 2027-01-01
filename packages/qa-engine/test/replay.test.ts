import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { readBundle } from '../src/index.js'
import { importReplay } from '../src/replay.js'

// Field names follow the documentation linked in src/replay.ts. Most events were written by hand.
const FROM = {
  target: { url: 'http://127.0.0.1:4178/pitter/', commit: '9ac23a042', appVersion: '0.6.6' },
  size: { width: 1440, height: 900 },
  theme: 'dark',
  lang: 'ko',
} as const
const PERSONAL = ['me@example.com', '홍길동', 'hunter2', 'Quarterly plan', 'person-1', 'session-1', '192.0.2.1']

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'qa-replay-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const run = async (content: string) => {
  const result = await importReplay({ ...FROM, content, out: dir })
  return { ...result, bundle: await readBundle(dir) }
}

const CHAIN =
  'button.primary.save:attr__aria-label="Quarterly plan"attr__value="hunter2"attr_id="save-42"href="/u/me@example.com"' +
  'nth-child="2"nth-of-type="1"text="Send to 홍길동; now";div.toolbar:nth-child="1"nth-of-type="1"text="홍길동"'
const posthog = (event: string, second: number, properties: object = {}, elements_chain = '') => ({
  id: `event-${second}`,
  distinct_id: 'person-1',
  event,
  timestamp: `2026-01-02T03:04:${String(second).padStart(2, '0')}.000Z`,
  elements_chain,
  person: { properties: { email: 'me@example.com', name: '홍길동' } },
  properties: {
    $session_id: 'session-1',
    $current_url: 'http://127.0.0.1:4178/tickets/42?mail=me@example.com#hunter2',
    $pathname: '/tickets/42',
    $ip: '192.0.2.1',
    ...properties,
  },
})
const POSTHOG = [
  posthog('$pageview', 1),
  posthog('$autocapture', 2, { $event_type: 'change', $el_text: 'Quarterly plan' }, CHAIN),
  posthog('$dead_click', 3, {}, CHAIN),
  posthog('$rageclick', 4, {}, CHAIN),
  posthog('$exception', 5, {
    $exception_list: [
      { type: 'SyntaxError', value: 'Unexpected token \'h\', "hunter2 홍길동"... is not valid JSON', mechanism: {} },
    ],
  }),
  posthog('$web_vitals', 6, { $web_vitals_INP_value: 640.4 }),
  posthog('$web_vitals', 7, { $web_vitals_INP_value: 90 }),
  posthog('홍길동 signed up', 8),
]

test('reads the answer of the PostHog events API', async () => {
  const { bundle, ignored } = await run(JSON.stringify({ next: null, results: [...POSTHOG].reverse() }))
  expect(bundle.manifest).toMatchObject({
    layer: 'L4',
    startedAt: '2026-01-02T03:04:01.000Z',
    finishedAt: '2026-01-02T03:04:06.000Z',
    views: [{ screen: 'tickets-id', result: { state: 'checked' } }],
  })
  expect(bundle.findings).toMatchObject([
    { category: 'ux', rule: 'dead-click', where: '/tickets/:id button.primary.save#save-#' },
    { category: 'ux', rule: 'rage-click' },
    {
      category: 'runtime',
      rule: 'js-error',
      actual: `SyntaxError: Unexpected token 'h', "…"... is not valid JSON`,
    },
    { category: 'perf', rule: 'slow-interaction', severity: 'P2', actual: 'It took 640 ms' },
  ])
  expect(bundle.findings[0]!.steps).toEqual([
    'Open /tickets/:id',
    'change button.primary.save#save-#',
    'click button.primary.save#save-#',
  ])
  expect(ignored).toEqual({ $web_vitals: 1, 'custom event': 1 })
})

test('reads the JSON lines of a PostHog batch export', async () => {
  const { bundle } = await run(POSTHOG.map((event) => `${JSON.stringify(event)}\n`).join(''))
  expect(bundle.findings.map((finding) => finding.rule)).toEqual([
    'dead-click',
    'rage-click',
    'js-error',
    'slow-interaction',
  ])
})

// Recorded with posthog-js 1.469.0 in the demo, and shortened. Only the outer element has a class.
const UNNAMED =
  'div:attr__role="log"attr__style="font-family: \\"Segoe UI\\", system-ui; padding: 40px 21px"nth-child="1"nth-of-type="1";' +
  'div:attr__style="flex: 1 1 0%; min-height: 0px"nth-child="1"nth-of-type="1";' +
  'div.transcript-viewport:attr__class="transcript-viewport"nth-child="1"nth-of-type="1";div.chat:attr__class="chat"'

test('places an element without a class or an id in the nearest one that has them', async () => {
  const { bundle } = await run(JSON.stringify([posthog('$dead_click', 1, {}, UNNAMED)]))
  expect(bundle.findings[0]!.where).toBe('/tickets/:id div.transcript-viewport div')
})

const openreplay = (name: string, second: number, properties: object = {}, more: object = {}) => ({
  event_id: `event-${second}`,
  $event_name: name,
  created_at: Date.UTC(2026, 0, 2, 3, 4, second),
  distinct_id: 'person-1',
  session_id: 'session-1',
  $current_url: 'http://127.0.0.1:4178/channels?mail=me@example.com',
  $current_path: '/channels',
  $auto_captured: true,
  $properties: { user_email: 'me@example.com', ...properties },
  ...more,
})
const SELECTOR = 'main > button[data-name="홍길동"].send:nth-child(3)'
const OPENREPLAY = [
  openreplay('LOCATION', 1),
  openreplay('INPUT', 2, { label: 'Password', value: 'hunter2' }),
  openreplay('CLICK', 3, { label: 'Send to 홍길동', selector: SELECTOR }),
  openreplay('ISSUE', 4, { context_string: 'Send to 홍길동' }, { issue_type: 'click_rage' }),
  openreplay('ISSUE', 5, { context_string: 'Quarterly plan' }, { issue_type: 'dead_click' }),
  openreplay('ISSUE', 6, {}, { issue_type: 'memory' }),
  openreplay('ERROR', 7, { name: 'TypeError', message: "Cannot read properties of null (reading 'id')" }),
]

test('reads the answer of the OpenReplay events API', async () => {
  const content = JSON.stringify({ data: { total: OPENREPLAY.length, events: [...OPENREPLAY].reverse() } })
  const { bundle, ignored } = await run(content)
  expect(bundle.findings).toMatchObject([
    {
      rule: 'rage-click',
      where: '/channels main > button[data-name].send:nth-child(#)',
      steps: ['Open /channels', 'click main > button[data-name].send:nth-child(#)'],
    },
    { rule: 'dead-click', where: '/channels an unnamed element' },
    { rule: 'js-error', actual: "Cannot read properties of null (reading 'id')" },
  ])
  expect(ignored).toEqual({ input: 1, 'issue memory': 1 })
})

const answer = (events: object[], total = events.length) => JSON.stringify({ data: { total, events } })

// The server code escapes every text, and names the problems its own model finds ml_*.
test('reads what the OpenReplay server sends', async () => {
  const { bundle } = await run(
    answer([
      openreplay('CLICK', 1, { label: 'Tom &amp; Co', selector: 'main &gt; button[title=&#34;hunter2&#34;]' }),
      openreplay('ISSUE', 2, { context_string: 'Tom &amp; Co' }, { issue_type: 'ml_dead_click' }),
      openreplay('ISSUE', 3, { context_string: 'Tom &amp; Co' }, { issue_type: 'ml_click_rage' }),
      openreplay('ERROR', 4, { message: 'No order &#34;hunter2&#34; for &#39;홍길동&#39;' }, { issue_type: '' }),
    ]),
  )
  expect(bundle.findings).toMatchObject([
    { rule: 'dead-click', where: '/channels main > button[title]' },
    { rule: 'rage-click', where: '/channels main > button[title]' },
    { rule: 'js-error', actual: `No order "…" for '…'` },
  ])
})

test('joins the pages of an OpenReplay answer', async () => {
  const pages = [OPENREPLAY.slice(0, 4), OPENREPLAY.slice(4)].map((page) => answer(page, OPENREPLAY.length))
  const { findings } = await run(pages.join('\n'))
  expect(findings.map(({ rule }) => rule)).toEqual(['rage-click', 'dead-click', 'js-error'])
  await expect(run(pages[0]!)).rejects.toThrow('4 of 7 events')
})

test.each([
  ['$properties', openreplay('CLICK', 1)],
  ['$current_url', openreplay('CLICK', 1)],
  ['issue_type', openreplay('ISSUE', 1, {}, { issue_type: 'dead_click' })],
])('refuses an OpenReplay answer without %s', async (column, event) => {
  const { $current_path: _, ...asked } = event
  await expect(run(answer([{ ...asked, [column]: undefined }]))).rejects.toThrow('Ask OpenReplay for the columns')
})

test('reads the event names of the OpenReplay documentation', async () => {
  const events = [openreplay('$pageview', 1), openreplay('$click', 2, { selector: '#send' })]
  const { bundle } = await run(JSON.stringify({ data: { events } }))
  expect(bundle).toMatchObject({ findings: [], manifest: { views: [{ screen: 'channels' }] } })
})

test.each([
  ['PostHog', JSON.stringify({ results: POSTHOG })],
  ['OpenReplay', JSON.stringify({ data: { events: OPENREPLAY } })],
])('writes nothing personal from %s', async (_name, content) => {
  for (const personal of ['me@example.com', '홍길동', 'hunter2']) expect(content).toContain(personal)
  const { findings, ignored } = await run(content)
  expect(findings.length).toBeGreaterThan(0)
  const written =
    (await readFile(join(dir, 'manifest.json'), 'utf8')) +
    (await readFile(join(dir, 'findings.json'), 'utf8')) +
    JSON.stringify(ignored)
  for (const personal of PERSONAL) expect(written).not.toContain(personal)
})

test.each([
  ['{"snapshots":["hunter2"]}', 'Expected PostHog events'],
  ['{"results":[]}', 'Expected PostHog events'],
  ['hunter2', 'neither JSON'],
  [JSON.stringify([posthog('only custom', 1)]), 'No page view'],
])('refuses %s without repeating it', async (content, reason) => {
  const failure = await run(content).then(
    () => '',
    (error: Error) => error.message,
  )
  expect(failure).toContain(reason)
  expect(failure).not.toContain('hunter2')
})
