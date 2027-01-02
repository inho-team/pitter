import { paperValue } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { Quotes } from '../src/trading/quotes.js'

const LISTED: Record<string, number> = { 'KRW-BTC': 63754000, 'KRW-SHIB': 0.00393, 'KRW-XRP': 1e-7 }
function setup() {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 })
  const request = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input))
    if (url.hostname === 'api.upbit.com') {
      const markets = url.searchParams.get('markets')!.split(',')
      return markets.every((m) => m in LISTED)
        ? Response.json(markets.map((market) => ({ market, trade_price: LISTED[market], extra: true })))
        : Response.json({ error: { name: 404 } }, { status: 404 })
    }
    const symbols = JSON.parse(url.searchParams.get('symbols')!) as string[]
    return Response.json(
      symbols.map((symbol) => ({ symbol, price: symbol === 'OLDUSDT' ? '0.00000000' : '46932.01000000' })),
    )
  })
  const log = vi.fn()
  return { request, log, quotes: new Quotes(log, request) }
}
afterEach(() => {
  vi.useRealTimers()
})

test('symbols go to the exchange that writes them that way, and others are never sent', async () => {
  const { quotes, request } = setup()
  expect(await quotes.get(['KRW-BTC', '005930', 'BTCUSDT', 'KRW-XRP'])).toEqual([
    { symbol: 'KRW-BTC', status: 'ok', price: '63754000', currency: 'KRW', exchange: 'upbit', at: 1_000_000 },
    { symbol: '005930', status: 'unknown' },
    { symbol: 'BTCUSDT', status: 'ok', price: '46932.01', currency: 'USDT', exchange: 'binance', at: 1_000_000 },
    { symbol: 'KRW-XRP', status: 'ok', price: '0.0000001', currency: 'KRW', exchange: 'upbit', at: 1_000_000 },
  ])
  expect(request).toHaveBeenCalledTimes(2)
  expect(JSON.stringify(request.mock.calls)).not.toContain('005930')
})

test('an unlisted symbol does not hide the others and is not asked for again right away', async () => {
  const { quotes, request } = setup()
  const all = ['KRW-BTC', 'KRW-NOPE', 'KRW-SHIB']
  expect((await quotes.get(all)).map((q) => q.status)).toEqual(['ok', 'unknown', 'ok'])
  request.mockClear()
  await Promise.all([quotes.get(all), quotes.get(all)])
  expect(request).not.toHaveBeenCalled()
  vi.setSystemTime(1_006_000)
  await Promise.all([quotes.get(all), quotes.get(all)])
  expect(request).toHaveBeenCalledTimes(1)
  expect(String(request.mock.calls[0]![0])).not.toContain('NOPE')
})

test('a request limit stops requests until the time given, without an old price or repeated logs', async () => {
  const { quotes, request, log } = setup()
  await quotes.get(['KRW-BTC'])
  vi.setSystemTime(1_006_000)
  request.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '30' } }))
  expect(await quotes.get(['KRW-BTC'])).toEqual([{ symbol: 'KRW-BTC', status: 'failed' }])
  await quotes.get(['KRW-BTC'])
  expect(request).toHaveBeenCalledTimes(2)
  expect(log).toHaveBeenCalledTimes(1)
  vi.setSystemTime(1_037_000)
  expect((await quotes.get(['KRW-BTC']))[0]!.status).toBe('ok')
})

test('an unexpected response is a failure, not a price', async () => {
  const { quotes, request, log } = setup()
  request.mockResolvedValueOnce(Response.json([{ market: 'KRW-BTC', trade_price: 'free' }]))
  expect(await quotes.get(['KRW-BTC'])).toEqual([{ symbol: 'KRW-BTC', status: 'failed' }])
  expect(log.mock.calls[0]![0]).toContain('Upbit ticker')
})

test('a pair listed at zero has no price', async () => {
  const { quotes } = setup()
  expect((await quotes.get(['OLDUSDT', 'BTCUSDT'])).map((q) => q.status)).toEqual(['unknown', 'ok'])
})

test('a valuation is exact for gains, losses and tiny prices', () => {
  expect(paperValue({ quantity: 3, cost: '50.00' }, '20')).toEqual({ value: '60.00', profit: '10.00', rate: '20.00' })
  expect(paperValue({ quantity: 3, cost: '50.00' }, '16.5')).toEqual({ value: '49.50', profit: '-0.50', rate: '-1.00' })
  expect(paperValue({ quantity: 0.5, cost: '10.00' }, '30')).toEqual({ value: '15.00', profit: '5.00', rate: '50.00' })
  expect(paperValue({ quantity: 1, cost: '0.00000200' }, '0.00000300').rate).toBe('50.00')
})
