import * as z from 'zod'

/** Prices keep eight decimal places because some coins trade far below one unit of their currency. */
const SCALE = 100_000_000n

/** The price in units of 1/SCALE, or undefined when the text is not a positive price. */
function units(price: string) {
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,8}))?$/.exec(price)
  const value = match && BigInt(match[1]! + (match[2] ?? '').padEnd(8, '0'))
  return value || undefined
}
/** Reads back an amount that decimal() wrote. */
const parse = (amount: string) => {
  const [whole = '0', part = ''] = amount.split('.')
  return BigInt(whole + part.padEnd(8, '0'))
}
/** At least two decimal places, without further trailing zeros. */
function decimal(n: bigint): string {
  if (n < 0n) return '-' + decimal(-n)
  const part = String(n % SCALE)
    .padStart(8, '0')
    .replace(/0{1,6}$/, '')
  return String(n / SCALE) + '.' + part
}
const divide = (a: bigint, b: bigint): bigint => (a < 0n ? -divide(-a, b) : (a * 2n + b) / (b * 2n))
/** Results of a division or a market price: two decimal places from one unit up, all eight below. */
function short(n: bigint) {
  const cent = SCALE / 100n
  return decimal(n >= SCALE || n <= -SCALE ? divide(n, cent) * cent : n)
}

/** Plain digits without trailing zeros, such as 3 or 0.0005. */
export const paperQuantity = (quantity: number) => quantity.toFixed(8).replace(/\.?0+$/, '')
/** Reads a typed quantity, or undefined when it is not plain digits with up to eight decimal places. */
export const readQuantity = (text: string) =>
  /^(?:0|[1-9]\d{0,5})(?:\.\d{1,8})?$/.test(text) ? Number(text) : undefined
/** A quantity in units of 1/SCALE. Within the order limits, a number holds eight decimal places exactly. */
const counted = (quantity: number) => parse(quantity.toFixed(8))

/** A simulated order. It never reaches a broker or an exchange. */
export const PaperOrder = z.strictObject({
  /** Chosen by the sender, so sending the same order again does not record it twice. */
  id: z.uuid(),
  side: z.enum(['buy', 'sell']),
  symbol: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9.-]{0,11}$/i)
    .toUpperCase(),
  /** Coins can be split, down to eight decimal places. */
  quantity: z
    .number()
    .positive()
    .max(999_999)
    .refine((n) => Number(n.toFixed(8)) === n),
  price: z.string().refine((price) => units(price) !== undefined),
})
export type PaperOrder = z.infer<typeof PaperOrder>

/** Price and total without floating point. The total is rounded to eight decimal places. */
export function paperAmounts({ price, quantity }: Pick<PaperOrder, 'price' | 'quantity'>) {
  const value = units(price)
  if (value === undefined) throw new Error('Invalid paper order price')
  return { price: decimal(value), total: decimal(divide(value * counted(quantity), SCALE)) }
}

export const PaperTrade = z.object({
  id: z.string(),
  side: z.enum(['buy', 'sell']),
  symbol: z.string(),
  quantity: z.number(),
  price: z.string(),
  total: z.string(),
  at: z.number(),
})
export type PaperTrade = z.infer<typeof PaperTrade>
export const PaperHolding = z.object({
  symbol: z.string(),
  quantity: z.number(),
  /** Average purchase price, rounded to two decimal places from one unit up. */
  average: z.string(),
  /** What the remaining quantity cost to buy. */
  cost: z.string(),
})
export type PaperHolding = z.infer<typeof PaperHolding>

/**
 * What is still held after the orders, oldest first. A sale takes its share of the cost with it, so the average
 * purchase price stays the same. Selling everything forgets the old average.
 */
export function paperHoldings(trades: Pick<PaperTrade, 'side' | 'symbol' | 'quantity' | 'total'>[]): PaperHolding[] {
  const held = new Map<string, { quantity: bigint; cost: bigint }>()
  for (const trade of trades) {
    const now = held.get(trade.symbol) ?? { quantity: 0n, cost: 0n }
    const quantity = counted(trade.quantity)
    if (trade.side === 'buy') {
      const cost = parse(trade.total)
      held.set(trade.symbol, { quantity: now.quantity + quantity, cost: now.cost + cost })
    } else if (quantity < now.quantity) {
      const left = now.quantity - quantity
      held.set(trade.symbol, { quantity: left, cost: divide(now.cost * left, now.quantity) })
    } else held.delete(trade.symbol)
  }
  return [...held]
    .map(([symbol, { quantity, cost }]) => ({
      symbol,
      quantity: Number(decimal(quantity)),
      average: short(divide(cost * SCALE, quantity)),
      cost: short(cost),
    }))
    .sort((a, b) => (a.symbol < b.symbol ? -1 : 1))
}

/** Trades are newest first. */
export const PaperTradeList = z.object({ trades: z.array(PaperTrade), holdings: z.array(PaperHolding) })
export type PaperTradeList = z.infer<typeof PaperTradeList>

/** The exchange that quotes a symbol, judged by how each one writes its pairs: KRW-BTC on Upbit, BTCUSDT on Binance. */
export function quoteSource(symbol: string) {
  const upbit = /^(KRW|BTC|USDT)-[A-Z0-9]+$/.exec(symbol)
  if (upbit) return { exchange: 'upbit' as const, currency: upbit[1]! }
  const binance = /^[A-Z0-9]+(USDT|USDC|BTC)$/.exec(symbol)
  return binance ? { exchange: 'binance' as const, currency: binance[1]! } : undefined
}

export const MAX_QUOTES = 100
export const QuoteQuery = z.object({
  symbols: z
    .string()
    .transform((text) => [...new Set(text.toUpperCase().split(','))])
    .pipe(
      z
        .array(z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,11}$/))
        .min(1)
        .max(MAX_QUOTES),
    ),
})
export const Quote = z.discriminatedUnion('status', [
  z.object({
    symbol: z.string(),
    status: z.literal('ok'),
    price: z.string(),
    currency: z.string(),
    exchange: z.enum(['upbit', 'binance']),
    /** When Pitter received the price. */
    at: z.number(),
  }),
  /** unknown: no connected exchange lists the symbol. failed: the exchange did not answer. */
  z.object({ symbol: z.string(), status: z.enum(['unknown', 'failed']) }),
])
export type Quote = z.infer<typeof Quote>
export const QuoteList = z.object({ quotes: z.array(Quote) })
export type QuoteList = z.infer<typeof QuoteList>

/** What a holding is worth at a price, before fees and taxes. */
export function paperValue({ quantity, cost }: Pick<PaperHolding, 'quantity' | 'cost'>, price: string) {
  const paid = parse(cost)
  const value = divide(parse(price) * counted(quantity), SCALE)
  return {
    value: short(value),
    profit: short(value - paid),
    rate: paid ? decimal(divide((value - paid) * 10_000n, paid) * (SCALE / 100n)) : '0.00',
  }
}
