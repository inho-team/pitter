import {
  PaperOrder,
  paperAmounts,
  paperHoldings,
  QuoteQuery,
  type ApiError,
  type PaperTrade,
  type PaperTradeList,
  type QuoteList,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type { Store } from '../storage/store.js'
import { Quotes } from './quotes.js'

/** Simulated orders on this computer. Nothing here can reach a broker or an exchange. */
export class PaperTrades {
  constructor(
    private store: Pick<Store, 'paperTrades'>,
    private quotes = new Quotes(),
  ) {}
  list(): PaperTradeList {
    const trades = this.store.paperTrades.list()
    return { holdings: paperHoldings(trades), trades: trades.reverse() }
  }
  prices(symbols: string[]) {
    return this.quotes.get(symbols)
  }
  /** Why the order cannot be recorded, or undefined when it can. */
  refusal(order: Pick<PaperOrder, 'side' | 'symbol' | 'quantity'>) {
    if (order.side === 'buy') return
    const held = this.list().holdings.find((x) => x.symbol === order.symbol)?.quantity ?? 0
    if (order.quantity > held)
      return 'You can sell only what you hold. Check your holdings in Trading and try a smaller quantity.'
  }
  /** Records the order once, or returns why it was refused. */
  add(order: PaperOrder) {
    const rows = this.store.paperTrades
    const trades = rows.list()
    if (trades.some((trade) => trade.id === order.id)) return
    const refused = this.refusal(order)
    if (refused) return refused
    // Holdings depend on the order of trades, so a clock that was set back must not move a sale before its purchase.
    const at = Math.max(Date.now(), trades.at(-1)?.at ?? 0)
    const trade: PaperTrade = { ...order, ...paperAmounts(order), at }
    rows.save(trade.id, trade, at)
  }
}

/** Current prices for the screen and the command. */
export async function answerQuotes(c: Context, trades: PaperTrades) {
  const query = QuoteQuery.safeParse(c.req.query())
  if (!query.success)
    return c.json({ code: 'bad_request', message: 'Check the symbols, then try again.' } satisfies ApiError, 400)
  return c.json({ quotes: await trades.prices(query.data.symbols) } satisfies QuoteList)
}

export function mountPaperTrades(app: Hono, trades: PaperTrades) {
  const path = '/api/v1/paper-trades'
  app.get(path, (c) => c.json(trades.list()))
  app.get(path + '/quotes', (c) => answerQuotes(c, trades))
  app.post(path, async (c) => {
    const order = PaperOrder.safeParse(await c.req.json().catch(() => null))
    if (!order.success)
      return c.json(
        { code: 'bad_request', message: 'Check the symbol, quantity and price, then try again.' } satisfies ApiError,
        400,
      )
    const refused = trades.add(order.data)
    if (refused) return c.json({ code: 'conflict', message: refused } satisfies ApiError, 409)
    return c.json(trades.list())
  })
}
