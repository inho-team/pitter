import { quoteSource, type Quote } from '@pitter/protocol'
import * as z from 'zod'

const UpbitTickers = z.array(z.object({ market: z.string(), trade_price: z.number().positive() }))
const BinancePrices = z.array(z.object({ symbol: z.string(), price: z.string().regex(/^\d+(?:\.\d+)?$/) }))

/** Decimal text of a JSON number, with at most eight decimal places. */
function text(n: number) {
  const plain = String(n)
  return /e|\.\d{9}/.test(plain) ? n.toFixed(8) : plain
}
const trim = (price: string) => (price.includes('.') ? price.replace(/\.?0+$/, '') : price)

/** Public prices only. Neither address needs a key, and no account detail is ever sent. */
const exchanges = {
  upbit: {
    name: 'Upbit ticker',
    url: (symbols: string[]) => 'https://api.upbit.com/v1/ticker?markets=' + symbols.map(encodeURIComponent).join(','),
    missing: 404,
    read: (body: unknown) => UpbitTickers.parse(body).map((x) => [x.market, text(x.trade_price)] as const),
  },
  binance: {
    name: 'Binance ticker/price',
    url: (symbols: string[]) =>
      'https://data-api.binance.vision/api/v3/ticker/price?symbols=' + encodeURIComponent(JSON.stringify(symbols)),
    missing: 400,
    read: (body: unknown) => BinancePrices.parse(body).map((x) => [x.symbol, x.price] as const),
  },
}
type Exchange = keyof typeof exchanges

const FRESH = 5_000
const UNKNOWN = 10 * 60_000

/** Current prices, fetched only when a screen or command asks. */
export class Quotes {
  private known = new Map<string, { quote: Quote; until: number }>()
  private paused: Partial<Record<Exchange, number>> = {}
  private broken = new Set<Exchange>()
  /** One request at a time per exchange, so several screens share the same answer. */
  private queue: Partial<Record<Exchange, Promise<unknown>>> = {}
  constructor(
    private log: (line: string) => void = () => {},
    private request: typeof fetch = fetch,
  ) {}

  async get(symbols: string[]): Promise<Quote[]> {
    const groups = new Map<Exchange, string[]>()
    for (const symbol of symbols) {
      const exchange = quoteSource(symbol)?.exchange
      if (exchange) groups.set(exchange, [...(groups.get(exchange) ?? []), symbol])
    }
    const found = new Map<string, Quote>()
    await Promise.all(
      [...groups].map(([exchange, group]) => {
        const run = (this.queue[exchange] ?? Promise.resolve()).then(async () => {
          for (const quote of await this.load(exchange, group)) found.set(quote.symbol, quote)
        })
        this.queue[exchange] = run
        return run
      }),
    )
    return symbols.map((symbol) => found.get(symbol) ?? { symbol, status: 'unknown' })
  }

  private async load(exchange: Exchange, symbols: string[]): Promise<Quote[]> {
    const now = Date.now()
    for (const [symbol, { until }] of this.known) if (until <= now) this.known.delete(symbol)
    const wanted = symbols.filter((symbol) => !this.known.has(symbol))
    if (wanted.length) {
      try {
        if ((this.paused[exchange] ?? 0) > now) throw new Error('waiting after a request limit')
        await this.fetch(exchange, wanted)
        this.broken.delete(exchange)
      } catch (error) {
        // Screens ask every few seconds. Log only the first failure in a row.
        if (!this.broken.has(exchange))
          this.log(`${exchanges[exchange].name} failed: ${error instanceof Error ? error.message : 'unknown error'}`)
        this.broken.add(exchange)
      }
    }
    return symbols.map((symbol) => this.known.get(symbol)?.quote ?? { symbol, status: 'failed' })
  }

  /** One unlisted symbol fails the whole request, so split until only the unlisted ones are left. */
  private async fetch(exchange: Exchange, symbols: string[]): Promise<void> {
    const { url, missing, read } = exchanges[exchange]
    const response = await this.request(url(symbols), {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (response.status === missing) {
      await response.body?.cancel()
      if (symbols.length === 1) return this.keep({ symbol: symbols[0]!, status: 'unknown' }, UNKNOWN)
      const half = Math.ceil(symbols.length / 2)
      await this.fetch(exchange, symbols.slice(0, half))
      return this.fetch(exchange, symbols.slice(half))
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 429 || response.status === 418)
        this.paused[exchange] = Date.now() + (Number(response.headers.get('retry-after')) || 60) * 1000
      throw new Error('HTTP ' + response.status)
    }
    const prices = new Map(read(await response.json()))
    const at = Date.now()
    for (const symbol of symbols) {
      const price = prices.get(symbol)
      if (price === undefined) throw new Error('no price for a requested symbol')
      // A pair that no longer trades can be listed at zero, which is not a price.
      if (!Number(price)) {
        this.keep({ symbol, status: 'unknown' }, UNKNOWN)
        continue
      }
      const { currency } = quoteSource(symbol)!
      this.keep({ symbol, status: 'ok', price: trim(price), currency, exchange, at }, FRESH)
    }
  }
  private keep(quote: Quote, ms: number) {
    this.known.set(quote.symbol, { quote, until: Date.now() + ms })
  }
}
