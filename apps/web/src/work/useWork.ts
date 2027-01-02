import type { PendingAsk, WorkCard } from '@pitter/protocol'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PitterClient } from '../api/client.js'

/** Receives cards only while viewed. undefined before the first arrives. On reconnect, on changes and it starts anew. */
export function useWork(client: PitterClient, on: boolean): WorkCard[] | undefined {
  const [cards, setCards] = useState<WorkCard[]>()
  useEffect(() => {
    if (!on) return
    const off = client.onMessage((m) => m.type === 'work.changed' && setCards(m.cards))
    client.send({ v: 1, type: 'work.watch', on: true })
    return () => {
      off()
      client.send({ v: 1, type: 'work.watch', on: false })
    }
  }, [client, on])
  return cards
}

// The server has one subscription per socket. Both the work floor and live activity can need it.
function askFeed(client: PitterClient) {
  const listeners = new Set<() => void>()
  let asks: PendingAsk[] = []
  let off: () => void
  function subscribe(listener: () => void) {
    listeners.add(listener)
    if (listeners.size === 1) {
      off = client.onMessage((m) => {
        if (m.type !== 'asks.changed') return
        asks = m.asks
        for (const notify of listeners) notify()
      })
      client.send({ v: 1, type: 'asks.watch', on: true })
    }
    return () => {
      listeners.delete(listener)
      if (listeners.size) return
      off()
      asks = []
      client.send({ v: 1, type: 'asks.watch', on: false })
    }
  }
  return { subscribe, get: () => asks }
}
const feeds = new WeakMap<PitterClient, ReturnType<typeof askFeed>>()
const empty: PendingAsk[] = []
const idle = { subscribe: () => () => {}, get: () => empty }

export function useAsks(client: PitterClient, on: boolean): PendingAsk[] {
  let source = feeds.get(client)
  if (!source) {
    source = askFeed(client)
    feeds.set(client, source)
  }
  const feed = on ? source : idle
  return useSyncExternalStore(feed.subscribe, feed.get)
}

/** Redraws text that changes as time passes. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}
