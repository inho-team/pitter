import { paperAmounts, paperHoldings, type PaperTrade } from '@pitter/protocol'
import type { PitterClient } from './client.js'

/** Simulated orders kept in memory for the demo and tests. */
export function createMockPaperTrades(): PitterClient['paperTrades'] {
  let trades: PaperTrade[] = []
  const snapshot = () => ({ trades, holdings: paperHoldings([...trades].reverse()) })
  return {
    list: async () => snapshot(),
    add: async (order) => {
      trades = [{ ...order, ...paperAmounts(order), at: Date.now() }, ...trades]
      return snapshot()
    },
  }
}
