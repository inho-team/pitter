import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PaperOrder,
  paperAmounts,
  paperHoldings,
  paperQuantity,
  readQuantity,
  type PaperTradeList,
} from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { mountPaperTrades, PaperTrades } from '../src/trading/paper-trades.js'

const order = (patch: object = {}) => ({
  id: randomUUID(),
  side: 'buy',
  symbol: 'demo',
  quantity: 3,
  price: '12.3',
  ...patch,
})

test('amounts stay exact and unusable orders are refused', () => {
  expect(paperAmounts({ price: '0.07', quantity: 999_999 })).toEqual({ price: '0.07', total: '69999.93' })
  expect(paperAmounts({ price: '9999999.99', quantity: 999_999 }).total).toBe('9999989990000.01')
  expect(paperAmounts({ price: '0.00000289', quantity: 3 })).toEqual({ price: '0.00000289', total: '0.00000867' })
  expect(paperAmounts({ price: '63754000', quantity: 0.0123 }).total).toBe('784174.20')
  expect(paperAmounts({ price: '12.30', quantity: 999_998.99999999 }).total).toBe('12299987.69999988')
  expect(PaperOrder.parse(order({ quantity: 0.00000001 })).quantity).toBe(0.00000001)
  expect(PaperOrder.parse(order({ symbol: '005930' })).symbol).toBe('005930')
  for (const patch of [
    { price: '0' },
    { price: '0.00' },
    { price: '1.234567891' },
    { price: '1000000000000' },
    { price: '-1' },
    { price: '1e3' },
    { quantity: 0 },
    { quantity: 0.000000001 },
    { quantity: 1_000_000 },
    { quantity: '1' },
    { symbol: 'TWO WORDS' },
    { side: 'short' },
    { account: 'real' },
  ])
    expect(PaperOrder.safeParse(order(patch)).success, JSON.stringify(patch)).toBe(false)
})

test('the history keeps the newest order first, records a repeated order once and survives a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-paper-trades-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  let store = openStore(dir)
  onTestFinished(() => store.close())
  const app = new Hono()
  mountPaperTrades(app, new PaperTrades(store))
  const post = (body: object) => app.request('/api/v1/paper-trades', { method: 'POST', body: JSON.stringify(body) })
  const first = order()
  await post(first)
  await post(first)
  const response = await post(order({ side: 'sell', quantity: 1, price: '5' }))
  const { trades, holdings } = (await response.json()) as PaperTradeList
  expect(trades).toMatchObject([
    { side: 'sell', symbol: 'DEMO', price: '5.00', total: '5.00' },
    { id: first.id, side: 'buy', symbol: 'DEMO', price: '12.30', total: '36.90' },
  ])
  expect(holdings).toEqual([{ symbol: 'DEMO', quantity: 2, average: '12.30', cost: '24.60' }])
  expect((await post(order({ price: 'free' }))).status).toBe(400)
  expect((await post(order({ side: 'sell' }))).status).toBe(409)
  expect((await post(order({ side: 'sell', symbol: 'OTHER', quantity: 1 }))).status).toBe(409)
  store.close()
  store = openStore(dir)
  expect(new PaperTrades(store).list()).toEqual({ trades, holdings })
  // A clock that was set back must not move the sale before its purchase.
  vi.useFakeTimers({ toFake: ['Date'], now: 1 })
  onTestFinished(() => void vi.useRealTimers())
  const late = new PaperTrades(store)
  expect(late.add(PaperOrder.parse(order({ side: 'sell', quantity: 2 })))).toBeUndefined()
  expect(late.list().trades[0]).toMatchObject({ side: 'sell', quantity: 2 })
  expect(late.list().holdings).toEqual([])
})

test('fractions add up exactly and can be sold out', () => {
  const trade = (side: 'buy' | 'sell', quantity: number) => ({
    side,
    symbol: 'KRW-BTC',
    quantity,
    ...paperAmounts({ price: '60000000', quantity }),
  })
  const trades = [trade('buy', 0.1), trade('buy', 0.2)]
  expect(paperHoldings(trades)).toEqual([
    { symbol: 'KRW-BTC', quantity: 0.3, average: '60000000.00', cost: '18000000.00' },
  ])
  expect(paperHoldings([...trades, trade('sell', 0.3)])).toEqual([])
  expect(['3', '0.01', '0.00000001', '1.', '.5', '1e3', '01', '1000000'].map(readQuantity)).toEqual([
    3,
    0.01,
    0.00000001,
    ...Array<undefined>(5),
  ])
  expect([100, 0.00000001, 1.5].map(paperQuantity)).toEqual(['100', '0.00000001', '1.5'])
})

test('a sale keeps the average purchase price, and buying again after selling out starts over', () => {
  const trade = (side: 'buy' | 'sell', quantity: number, price: string, symbol = 'DEMO') => ({
    side,
    symbol,
    quantity,
    ...paperAmounts({ price, quantity }),
  })
  const trades = [trade('buy', 1, '10'), trade('buy', 2, '20')]
  expect(paperHoldings(trades)).toEqual([{ symbol: 'DEMO', quantity: 3, average: '16.67', cost: '50.00' }])
  trades.push(trade('sell', 1, '99'))
  expect(paperHoldings(trades)).toEqual([{ symbol: 'DEMO', quantity: 2, average: '16.67', cost: '33.33' }])
  trades.push(trade('sell', 2, '1'), trade('buy', 1, '5'), trade('buy', 1, '7', 'ALPHA'))
  expect(paperHoldings(trades)).toEqual([
    { symbol: 'ALPHA', quantity: 1, average: '7.00', cost: '7.00' },
    { symbol: 'DEMO', quantity: 1, average: '5.00', cost: '5.00' },
  ])
})
