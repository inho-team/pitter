import { mkdir } from 'node:fs/promises'
import * as z from 'zod'
import { writeBundle } from './bundle.js'
import { viewId, type QaCheckFinding, type QaNewFinding, type QaView } from './contract.js'
import type { ImportedFrom } from './imported.js'
import { mask, slug } from './private.js'
import { normalise } from './runtime.js'

// Formats: https://posthog.com/docs/api/events, https://posthog.com/docs/cdp/batch-exports and
// https://docs.openreplay.com/en/api, and for OpenReplay also its server code (backend/pkg/analytics/events). Everything a person typed or read stays out: element texts, attribute values,
// input values, query strings and who the person was.

type Signal = Omit<QaCheckFinding, 'where'>
/** One recorded event with everything personal already left out. */
type Moment = { at: number; session: string; path: string; did?: string; signal?: Signal; where?: string }
/** `null` is an event this importer has no use for. */
type Read = { name: string; moment: Moment | null }

const time = z.union([z.string(), z.number()]).transform((value, context) => {
  const at = new Date(value).getTime()
  if (Number.isNaN(at)) context.addIssue('Not a time')
  return at
})
const text = z.string().nullish()

const PostHogProperties = z.looseObject({
  $current_url: text,
  $pathname: text,
  $session_id: text,
  $event_type: text,
  $exception_list: z.array(z.looseObject({ type: text, value: text })).nullish(),
  $web_vitals_INP_value: z.number().nullish(),
})
const PostHogEvent = z.looseObject({
  event: z.string(),
  timestamp: time,
  elements_chain: text,
  properties: PostHogProperties,
})
const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&#34;': '"', '&#39;': "'" }
/** OpenReplay escapes its texts for HTML. Left like that, quoted words would not be found and removed. */
const escaped = text.transform((value) => value?.replace(/&(?:lt|gt|amp|#34|#39);/g, (entity) => ENTITIES[entity]!))
const OpenReplayEvent = z.looseObject({
  $event_name: z.string(),
  created_at: time,
  session_id: z.union([z.string(), z.number()]).nullish(),
  $current_url: escaped,
  $current_path: escaped,
  issue_type: text,
  $properties: z
    .looseObject({ message: escaped, label: escaped, selector: escaped, context_string: escaped })
    .nullish(),
})
type OpenReplayEvent = z.infer<typeof OpenReplayEvent>
const OpenReplayAnswer = z.object({
  data: z.object({ total: z.number().nullish(), events: z.array(OpenReplayEvent) }),
})

/** Keeps plain words of an address. A segment that could be an id or a name becomes `:id`, and the query goes. */
function safePath(address: string | null | undefined): string {
  const path = URL.parse(address ?? '/', 'http://127.0.0.1')?.pathname ?? '/'
  const parts = path.split('/').filter(Boolean)
  return `/${parts.map((part) => (/^[a-z][a-z-]{0,30}$/.test(part) ? part : ':id')).join('/')}`
}

/**
 * The innermost element as tag, classes and id, after the nearest element around it that has a class or an id if it has
 * none itself. The chain also holds the text and every attribute of each element.
 */
function chainElement(chain: string | null | undefined): string {
  const elements = (chain ?? '').match(/(?:[^;"]|"(?:[^"\\]|\\.)*")+/g) ?? []
  const names = elements.map((element) => {
    const tag = /^[^:"\s]*/.exec(element)![0]
    const id = /[:"]attr_id="((?:[^"\\]|\\.)*)"/.exec(element)?.[1]
    return id ? `${tag}#${id}` : tag
  })
  const named = names.findIndex((name) => /[.#]/.test(name))
  return normalise(mask((named > 0 ? [names[named], names[0]] : names.slice(0, 1)).join(' '))) || 'an unnamed element'
}

/** A selector without its attribute values, which can hold what the page showed. */
const safeSelector = (selector: string | null | undefined) =>
  normalise(mask((selector ?? '').replace(/=(?:"[^"]*"|'[^']*'|[^\]]*)(?=\s*[is]?\])/g, ''))) || 'an unnamed element'

/** An error text without what it quotes. JSON errors, for one, repeat the text they could not read. */
const safeMessage = (message: string) =>
  mask(message.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, '"…"').replace(/'(?![\w$.]*')[^']*'/g, "'…'")).slice(0, 1000)

const deadClick: Signal = {
  severity: 'P2',
  category: 'ux',
  rule: 'dead-click',
  expected: 'The click does something',
  actual: 'Nothing happened after the click',
}
const rageClick: Signal = {
  severity: 'P2',
  category: 'ux',
  rule: 'rage-click',
  expected: 'One click is enough',
  actual: 'The person clicked the same place again and again',
}
const jsError = (message: string): Signal => ({
  severity: 'P1',
  category: 'runtime',
  rule: 'js-error',
  expected: 'No error',
  actual: safeMessage(message) || '(no message)',
})
/** The limits of a good and a poor INP: https://web.dev/articles/inp */
const slowInteraction = (ms: number): Signal => ({
  severity: ms > 500 ? 'P2' : 'P3',
  category: 'perf',
  rule: 'slow-interaction',
  expected: 'The page responds within 200 ms',
  actual: `It took ${Math.round(ms)} ms`,
})

function readPostHog(raw: unknown): Read {
  const { event, timestamp, elements_chain, properties } = PostHogEvent.parse(raw)
  const base = {
    at: timestamp,
    session: properties.$session_id ?? '',
    path: safePath(properties.$pathname ?? properties.$current_url),
  }
  const on = chainElement(elements_chain)
  const moment = (): Moment | null => {
    switch (event) {
      case '$pageview':
        return { ...base, did: `Open ${base.path}` }
      case '$autocapture':
        return { ...base, did: `${/^(click|change|submit)$/.exec(properties.$event_type ?? '')?.[0] ?? 'use'} ${on}` }
      case '$dead_click':
        return { ...base, did: `click ${on}`, signal: deadClick, where: on }
      case '$rageclick':
        return { ...base, did: `click ${on} repeatedly`, signal: rageClick, where: on }
      case '$exception': {
        const [first] = properties.$exception_list ?? []
        return { ...base, signal: jsError([first?.type, first?.value].filter(Boolean).join(': ')) }
      }
      case '$web_vitals': {
        const ms = properties.$web_vitals_INP_value
        return ms && ms > 200 ? { ...base, signal: slowInteraction(ms) } : null
      }
      default:
        return null
    }
  }
  return { name: event.startsWith('$') ? event : 'custom event', moment: moment() }
}

/** An issue names its element by the text on it. The click that caused it has the same text and a selector. */
function openReplayReader() {
  const clicked = new Map<string, string>()
  return (event: OpenReplayEvent): Read => {
    const { $properties: properties, issue_type: issue } = event
    const session = String(event.session_id ?? '')
    const base = { at: event.created_at, session, path: safePath(event.$current_path ?? event.$current_url) }
    if (issue) {
      const signal = { dead_click: deadClick, click_rage: rageClick }[issue.replace(/^ml_/, '')]
      const where = clicked.get(`${session} ${properties?.context_string || 'no text'}`) ?? 'an unnamed element'
      return { name: `issue ${slug(issue, 'unknown')}`, moment: signal ? { ...base, signal, where } : null }
    }
    // The documentation writes $pageview and $click, and the server stores LOCATION and CLICK.
    const name = event.$event_name.replace('$', '').toLowerCase()
    if (name === 'pageview' || name === 'location') return { name, moment: { ...base, did: `Open ${base.path}` } }
    if (name === 'error') return { name, moment: { ...base, signal: jsError(properties?.message ?? '') } }
    if (name !== 'click') return { name: event.$auto_captured === false ? 'custom event' : name, moment: null }
    const on = safeSelector(properties?.selector)
    if (properties?.label) clicked.set(`${session} ${properties.label}`, on)
    return { name, moment: { ...base, did: `click ${on}` } }
  }
}

const json = (line: string): unknown => {
  try {
    return JSON.parse(line)
  } catch {
    // The parser's own message quotes the text.
    throw new Error('This file is neither JSON nor one JSON object per line')
  }
}
const rows = (value: unknown, key: string) =>
  typeof value === 'object' && value !== null && Array.isArray((value as Record<string, unknown>)[key])
    ? ((value as Record<string, unknown>)[key] as unknown[])
    : undefined

/** The server leaves out every column that was not asked for, and sends 200 events at most. Both would hide problems. */
function readOpenReplay(answers: unknown[]): Read[] {
  const pages = z.array(OpenReplayAnswer).parse(answers)
  const events = pages.flatMap(({ data }) => data.events)
  const bare = ({ $event_name, $current_url, $current_path, $properties, issue_type }: OpenReplayEvent) =>
    ($current_url ?? $current_path) == null || !$properties || ($event_name === 'ISSUE' && !issue_type)
  if (events.some(bare))
    throw new Error('Ask OpenReplay for the columns $current_url, $properties and issue_type. See docs/qa-engine.md')
  const total = Math.max(...pages.map(({ data }) => data.total ?? 0))
  if (events.length < total)
    throw new Error(`This file holds ${events.length} of ${total} events. Save every page, one answer per line`)
  return events.sort((a, b) => a.created_at - b.created_at).map(openReplayReader())
}

/** Tells the documented containers apart: a PostHog answer, a PostHog batch export and an OpenReplay answer. */
function readExport(content: string): Read[] {
  const lines = content.split('\n').filter((line) => line.trim())
  let whole: unknown
  try {
    whole = JSON.parse(content)
  } catch {
    whole = lines.map(json)
  }
  const answers = Array.isArray(whole) ? whole : [whole]
  if (answers.length && answers.every((answer) => rows((answer as { data?: unknown } | null)?.data, 'events')))
    return readOpenReplay(answers)
  const events = rows(whole, 'results') ?? (Array.isArray(whole) ? whole : [whole])
  if (!events.length || !events.every((event) => z.object({ event: z.string() }).safeParse(event).success))
    throw new Error('Expected PostHog events or an OpenReplay event list. See docs/qa-engine.md')
  return events.map(readPostHog)
}

type Replay = ImportedFrom & { content: string; out: string }

/** Turns the events of recorded sessions into an evidence bundle. Each page is one view. */
export async function importReplay({ content, out, target, size, theme, lang }: Replay) {
  const read = readExport(content)
  const ignored: Record<string, number> = {}
  for (const { name, moment } of read) if (!moment) ignored[name] = (ignored[name] ?? 0) + 1
  const moments = read.flatMap(({ moment }) => moment ?? []).sort((a, b) => a.at - b.at)
  if (!moments.length) throw new Error('No page view, click or problem in this file')

  const views = new Map<string, QaView>()
  const findings: QaNewFinding[] = []
  const before = new Map<string, string[]>()
  for (const { session, path, did, signal, where } of moments) {
    const view: QaView = {
      screen: slug(path, 'home'),
      size,
      theme,
      lang,
      steps: [],
      result: { state: 'checked' },
      shots: [],
    }
    const id = viewId(view)
    views.set(id, view)
    const steps = [...(before.get(session) ?? []), ...(did ? [did] : [])].slice(-5)
    before.set(session, steps)
    if (!signal) continue
    const place = where ?? (signal.category === 'runtime' ? normalise(signal.actual) : 'whole page')
    findings.push({ ...signal, view: id, where: `${path} ${place}`, steps, shots: [] })
  }
  await mkdir(out, { recursive: true })
  await writeBundle(
    out,
    {
      version: 1,
      layer: 'L4',
      target,
      startedAt: new Date(moments[0]!.at).toISOString(),
      finishedAt: new Date(moments.at(-1)!.at).toISOString(),
      views: [...views.values()],
    },
    findings,
  )
  return { views: [...views.values()], findings, ignored }
}
