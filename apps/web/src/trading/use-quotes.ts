import { useEffect, useState } from 'react'
import { MAX_QUOTES, quoteSource, type Quote } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'

const EVERY = 10_000

/** Current prices by symbol, refreshed while the tab is on screen. Symbols no exchange could list are never asked for. */
export function useQuotes(client: PitterClient['paperTrades'], symbols: string[], active: boolean) {
  const [quotes, setQuotes] = useState<ReadonlyMap<string, Quote>>(new Map())
  const key = [...new Set(symbols)].filter(quoteSource).sort().slice(0, MAX_QUOTES).join(',')
  useEffect(() => {
    if (!active || !key) return
    const wanted = key.split(',')
    let live = true
    let busy = false
    const load = async () => {
      if (busy || document.hidden) return
      busy = true
      const next = await client.quotes(wanted).then(
        (data) => data.quotes,
        // An old price must not pass for the current one.
        () => wanted.map((symbol): Quote => ({ symbol, status: 'failed' })),
      )
      busy = false
      if (live) setQuotes(new Map(next.map((quote) => [quote.symbol, quote])))
    }
    void load()
    const timer = setInterval(() => void load(), EVERY)
    const shown = () => void load()
    document.addEventListener('visibilitychange', shown)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [client, key, active])
  return quotes
}
