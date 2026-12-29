import { TrendCode, TrendQuery, TrendResults, TrendsState, TrendsChange } from '@pitter/protocol'
import { args, json, text, UsageError, flat, integer } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

const errors = {
  unsupported: 'Country unavailable. Choose another country.',
  limited: 'Requests limited. Wait for the next check.',
  unavailable: 'Daily searches unavailable. Wait for the next check.',
}
function country(raw: string) {
  const code = TrendCode.safeParse(raw)
  if (!code.success) throw new UsageError('Choose a country from pitter trends list.')
  return code.data
}
async function show(command: string, argv: string[], io: Io) {
  const { values } = args(argv, { json, geo: text, purpose: text, limit: text, summary: { type: 'boolean' } }, 0)
  const summary = command === 'summary' || values.summary
  const q = TrendQuery.safeParse({
    geo: values.geo,
    purpose: values.purpose,
    limit: integer('limit', values.limit, summary ? 5 : 10, 50),
  })
  if (!q.success) throw new UsageError('Choose a supported country and use --purpose video or market.')
  const params = new URLSearchParams({ purpose: q.data.purpose, limit: String(q.data.limit) })
  if (q.data.geo) params.set('geo', q.data.geo)
  const data = await call(io, 'GET', '/trends/items?' + params, TrendResults)
  if (values.json) return io.out(JSON.stringify(data) + '\n')
  io.out(data.boundary + '\n' + data.caption + '\n')
  if (!data.items.length) io.out('No matching searches. Check enabled countries with pitter trends list.\n')
  for (const item of data.items) {
    io.out(
      [item.countries.join(', '), flat(item.title), item.traffic, item.publishedAt, item.stale ? '(stale)' : ''].join(
        '  ',
      ) + '\n',
    )
    for (const story of item.news.slice(0, summary ? 1 : 3)) io.out('  ' + flat(story.title) + '  ' + story.url + '\n')
  }
}
function change(command: string | undefined, argv: string[]) {
  switch (command) {
    case 'list':
      return { asJson: args(argv, { json }, 0).values.json }
    case 'interval': {
      const { values, positionals } = args(argv, { json }, 1)
      return { asJson: values.json, body: { op: command, minutes: Number(positionals[0]) } }
    }
    case 'filters': {
      const { values, positionals } = args(
        argv,
        { json, include: { ...text, multiple: true }, exclude: { ...text, multiple: true } },
        1,
      )
      return {
        asJson: values.json,
        body: {
          op: command,
          code: country(positionals[0]!),
          includeKeywords: values.include ?? [],
          excludeKeywords: values.exclude ?? [],
        },
      }
    }
    case 'on':
    case 'off':
    case 'refresh': {
      const { values, positionals } = args(argv, { json }, 1, command === 'refresh' ? 1 : 10)
      const codes = positionals.map(country)
      return {
        asJson: values.json,
        body:
          command === 'refresh' ? { op: command, code: codes[0] } : { op: 'bulk', codes, enabled: command === 'on' },
      }
    }
    default:
      throw new UsageError('Use trends list, on, off, interval, filters, refresh, show or summary.')
  }
}

export async function trends(command: string | undefined, argv: string[], io: Io): Promise<number> {
  if (command === 'show' || command === 'summary') {
    await show(command, argv, io)
    return 0
  }
  const { asJson, body } = change(command, argv)
  const input = body && TrendsChange.safeParse(body)
  if (input && !input.success) throw new UsageError('Check the filters or choose an interval from 30 to 60 minutes.')
  const data = await call(io, input ? 'POST' : 'GET', '/trends', TrendsState, input?.data, 30000)
  if (asJson) io.out(JSON.stringify(data) + '\n')
  else {
    io.out('Daily searches · ' + data.intervalMinutes + ' min\n')
    for (const row of data.countries)
      if (!input || row.enabled || argv.some((code) => code.toUpperCase() === row.code))
        io.out(
          [
            row.code,
            row.nameEn,
            row.enabled ? 'on' : 'off',
            row.enabled && row.error ? errors[row.error] : '',
            row.enabled && row.nextAttemptAt ? 'next ' + new Date(row.nextAttemptAt).toISOString() : '',
          ]
            .join(' ')
            .trim() + '\n',
        )
  }
  return 0
}
