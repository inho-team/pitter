import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const trades = [{ id: 'a', side: 'buy', symbol: 'DEMO', quantity: 3, price: '12.30', total: '36.90', at: 0 }]
const holdings = [{ symbol: 'DEMO', quantity: 0.0000003, average: '12.30', cost: '36.90' }]

test('trade list reads the simulated orders and offers no way to place one', async () => {
  const t = rig({ reply: { trades, holdings } })
  expect(await run(['trade', 'list'], t.io), t.err()).toBe(0)
  expect(t.calls[0]).toMatchObject({ method: 'GET', url: expect.stringMatching(/\/cli\/v1\/paper-trades$/) })
  expect(t.out()).toBe('1970-01-01T00:00:00.000Z  buy  DEMO  3  12.30  36.90\n')
  expect(await run(['trade', 'buy'], t.io)).toBe(2)
  expect(t.calls).toHaveLength(1)
  const empty = rig({ reply: { trades: [], holdings: [] } })
  expect(await run(['trade', 'list'], empty.io)).toBe(0)
  expect(await run(['trade', 'holdings'], empty.io)).toBe(0)
  expect(empty.out()).toBe('No simulated orders.\nNo simulated holdings.\n')
  const held = rig({ reply: { trades, holdings } })
  expect(await run(['trade', 'holdings'], held.io)).toBe(0)
  expect(await run(['trade', 'holdings', '--json'], held.io)).toBe(0)
  const quotes = [
    { symbol: 'KRW-BTC', status: 'ok', price: '60000000', currency: 'KRW', exchange: 'upbit', at: 0 },
    { symbol: 'DEMO', status: 'unknown' },
  ]
  const priced = rig({ reply: { quotes } })
  expect(await run(['trade', 'quote', 'krw-btc', 'demo'], priced.io)).toBe(0)
  expect(priced.calls[0]!.url).toMatch(/paper-trades\/quotes\?symbols=KRW-BTC%2CDEMO$/)
  expect(priced.out()).toBe(
    'KRW-BTC  60000000  KRW  upbit  1970-01-01T00:00:00.000Z\nDEMO  not listed on Upbit or Binance\n',
  )
  expect(held.out()).toBe('DEMO  0.0000003  12.30  36.90\n' + JSON.stringify({ holdings }) + '\n')
})
