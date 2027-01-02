import { paperAmounts, paperHoldings, quoteSource, type PaperTrade, type Quote } from '@pitter/protocol'
import type { PitterClient } from './client.js'

/** Made-up prices. */
const PRICES: Record<string, string> = { 'KRW-BTC': '60000000', BTCUSDT: '45000.5' }

/** Simulated orders kept in memory for the demo and tests. */
export function createMockPaperTrades(): PitterClient['paperTrades'] {
  let trades: PaperTrade[] = []
  const snapshot = () => ({ trades, holdings: paperHoldings([...trades].reverse()) })
  return {
    list: async () => snapshot(),
    quotes: async (symbols) => ({
      quotes: symbols.map((symbol): Quote => {
        const price = PRICES[symbol]
        const source = quoteSource(symbol)
        return price && source
          ? { symbol, status: 'ok', price, ...source, at: Date.now() }
          : { symbol, status: 'unknown' }
      }),
    }),
    add: async (order) => {
      trades = [{ ...order, ...paperAmounts(order), at: Date.now() }, ...trades]
      return snapshot()
    },
  }
}
