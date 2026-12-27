import Constants from 'expo-constants'
import type { PendingAsk } from '@pitter/protocol'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AppState } from 'react-native'
import { Outbox } from '../state/outbox'
import { clearOutbox, deviceOutbox } from '../state/device-outbox'
import { drafts } from '../state/device-drafts'
import { applyMessage, applyTree, BadMessage, EMPTY, type Lists } from '../state/lists'
import { Live, type Talk } from '../state/live'
import { Rooms, type RoomsState } from '../state/rooms'
import { uploads } from '../state/uploads'
import type { SessionRef } from '../state/views'
import { channelAct, channelSkills, channels, check, claim, tree, unpair, type Credentials } from './api'
import { deviceVault } from './device-vault'
import { ServerLink, type Phase, type Socket } from './link'
import type { PairTarget } from './pair-link'

type Session =
  | { kind: 'loading' }
  /** revoked: disconnected because the computer removed this phone's registration. */
  | { kind: 'unpaired'; revoked: boolean }
  | { kind: 'paired'; credentials: Credentials }

export type Connection = {
  session: Session
  phase: Phase
  lists: Lists
  /** The last time the lists were correct. */
  seenAt?: number
  /** The type of the message that could not be read. */
  problem?: string
  alternates: string[]
  addComputer(target: PairTarget, name: string): Promise<void>
  removeComputer(origin: string): Promise<boolean>
  pair(target: PairTarget, name: string): Promise<void>
  /** Removes this phone's registration. false if the server was out of reach and it was deleted only on the phone. */
  leave(): Promise<boolean>
  retry(): void
  /** Reads one computer's repository list again now. */
  /** Reads the repository list again. Finishes when the read is done, even if it failed. */
  reload(hostId: string): Promise<void>
  /** Chat subscriptions and requests. The same one is used even when the connection changes. */
  outbox: Outbox
  live: Live
  /** Channels. New data arrives only while connected. */
  rooms: Rooms
}

const Context = createContext<Connection | undefined>(undefined)

export function useConnection(): Connection {
  const c = useContext(Context)
  if (!c) throw new Error('useConnection was used outside ConnectionProvider.')
  return c
}

/** Subscribes to one chat while it is being viewed. */
export function useTalk(ref: SessionRef): Talk {
  const { live } = useConnection()
  const { hostId, sessionId } = ref
  useEffect(() => live.open({ hostId, sessionId }), [live, hostId, sessionId])
  return useSyncExternalStore(live.subscribe, () => live.talk({ hostId, sessionId }))
}

/** Questions and approvals waiting for an answer. undefined if the computer's pitter cannot report them. */
export function useAsks(): PendingAsk[] | undefined {
  const { live } = useConnection()
  return useSyncExternalStore(live.subscribe, () => live.asks)
}

/** The channel's current state. */
export function useRooms(): RoomsState {
  const { rooms } = useConnection()
  return useSyncExternalStore(rooms.subscribe, () => rooms.state)
}

export const appVersion = Constants.expoConfig?.version ?? ''

/** React Native's WebSocket takes request headers as its third argument. The token does not go in the address. */
const NativeSocket = WebSocket as unknown as new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => Socket

const openSocket = (c: Credentials): Socket =>
  new NativeSocket(`${c.origin.replace(/^http/, 'ws')}/api/v1/ws`, [], {
    headers: { authorization: `Bearer ${c.token}` },
  })

function useAlternate(
  phase: Phase,
  credentials: Credentials | undefined,
  alternates: Credentials[],
  outbox: Outbox,
  linkRef: { current: ServerLink | undefined },
  switchTo: (c: Credentials) => void,
  edits: { current: number },
) {
  const offline = phase.kind === 'offline' && phase.reason === 'unreachable'
  useEffect(() => {
    if (!credentials || !offline || !alternates.length) return
    let done = false
    const current = linkRef.current
    const blocked = () =>
      done ||
      linkRef.current !== current ||
      AppState.currentState === 'background' ||
      outbox.problem ||
      outbox.list.length > 0 ||
      drafts.pending ||
      uploads.list?.some((item) => item.state !== 'done')
    const find = async () => {
      if (blocked()) return
      const version = edits.current
      const candidate = await Promise.any(
        alternates.map(async (c) => {
          await check(fetch, c)
          return c
        }),
      )
      if (blocked() || version !== edits.current) return
      const next = [...alternates.filter((c) => c !== candidate), credentials]
      await deviceVault.save({ ...candidate, alternates: next })
      if (version !== edits.current || linkRef.current !== current) return
      if (blocked()) {
        await deviceVault.save({ ...credentials, alternates })
        return
      }
      current?.stop()
      outbox.stop()
      clearOutbox()
      switchTo(candidate)
    }
    const attempt = () => {
      void find()
        .catch(() => {})
        .finally(() => {
          if (!done) timer = setTimeout(attempt, 5000)
        })
    }
    let timer = setTimeout(attempt, 150)
    return () => {
      done = true
      clearTimeout(timer)
    }
  }, [offline, credentials, alternates, outbox, linkRef, switchTo, edits])
}

function registrations(
  credentials: Credentials | undefined,
  alternates: Credentials[],
  setAlternates: (list: Credentials[]) => void,
  beginEdit: () => () => boolean,
): Pick<Connection, 'addComputer' | 'removeComputer'> {
  return {
    addComputer: async (target, name) => {
      if (!credentials || [credentials, ...alternates].some((c) => c.origin === target.origin))
        throw Error('Already paired')
      const current = beginEdit()
      const added = await claim(fetch, target, name)
      const next = [...alternates, added]
      try {
        if (!current()) throw Error('Connection changed')
        beginEdit()
        await deviceVault.save({ ...credentials, alternates: next })
      } catch (e) {
        await unpair(fetch, added).catch(() => {})
        throw e
      }
      setAlternates(next)
    },
    removeComputer: async (origin) => {
      const removed = alternates.find((c) => c.origin === origin)
      if (!credentials || !removed) return false
      beginEdit()
      const next = alternates.filter((c) => c !== removed)
      await deviceVault.save({ ...credentials, alternates: next })
      setAlternates(next)
      return unpair(fetch, removed).then(
        () => true,
        () => false,
      )
    },
  }
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ kind: 'loading' })
  const [alternates, setAlternates] = useState<Credentials[]>([])
  const [phase, setPhase] = useState<Phase>({ kind: 'connecting' })
  const [lists, setLists] = useState<Lists>(EMPTY)
  const [seenAt, setSeenAt] = useState<number>()
  const [problem, setProblem] = useState<string>()
  // Points only at the current connection, regardless of rendering.
  const edits = useRef(0)
  const linkRef = useRef<ServerLink>(undefined)
  const reloadRef = useRef<(hostId: string) => Promise<void>>(undefined)
  const [live] = useState(() => new Live())
  const [outbox] = useState(() => new Outbox(live))
  const [rooms] = useState(() => new Rooms())
  const credentials = session.kind === 'paired' ? session.credentials : undefined

  const forget = useCallback(
    async (revoked: boolean) => {
      edits.current++
      linkRef.current?.stop()
      outbox.stop()
      clearOutbox()
      live.clear()
      rooms.clear()
      drafts.clear()
      uploads.clear()
      setLists(EMPTY)
      setSeenAt(undefined)
      setProblem(undefined)
      setAlternates([])
      setSession({ kind: 'unpaired', revoked })
      await deviceVault.clear()
    },
    [live, rooms, outbox],
  )

  useEffect(() => {
    deviceVault.load().then(
      (c) => {
        if (!c) return setSession({ kind: 'unpaired', revoked: false })
        const { alternates = [], ...credentials } = c
        setAlternates(alternates)
        setSession({ kind: 'paired', credentials })
      },
      // If storage cannot be read, treat it as not registered. The value is not deleted.
      () => setSession({ kind: 'unpaired', revoked: false }),
    )
  }, [])

  useEffect(() => {
    if (!credentials) return
    outbox.start(deviceOutbox(credentials))
    // For repository lists, use only the reply to the last request for each computer.
    const asked = new Map<string, number>()
    const connected = new Set<string>()
    let current = true
    const loadTree = (hostId: string) => {
      const n = (asked.get(hostId) ?? 0) + 1
      asked.set(hostId, n)
      const put = (repos?: Awaited<ReturnType<typeof tree>>) => {
        if (current && asked.get(hostId) === n) setLists((l) => applyTree(l, hostId, repos))
      }
      return tree(fetch, credentials, hostId).then(put, () => put())
    }
    reloadRef.current = loadTree
    const l = new ServerLink(
      { check: () => check(fetch, credentials), socket: () => openSocket(credentials) },
      {
        phase: (p) => {
          setPhase(p)
          if (p.kind !== 'connected') {
            live.closed()
            rooms.stop()
          } else
            rooms.start({
              list: (revision) => channels(fetch, credentials, revision),
              act: (action) => channelAct(fetch, credentials, action),
              skills: () => channelSkills(fetch, credentials),
            })
          // Keep the time of the disconnect as the `as of` time. It does not change while retrying.
          setSeenAt((at) => (p.kind === 'connected' ? undefined : (at ?? Date.now())))
        },
        opened: () => {
          connected.clear()
          setProblem(undefined)
          live.opened((m) => l.send(m))
        },
        message: (m) => {
          live.receive(m)
          if (m.type === 'hosts.changed')
            for (const h of m.hosts) {
              if (h.state !== 'connected') connected.delete(h.id)
              else if (!connected.has(h.id)) {
                connected.add(h.id)
                loadTree(h.id)
              }
            }
          if (m.type === 'tree.changed') loadTree(m.hostId)
          setLists((old) => {
            try {
              return applyMessage(old, m)
            } catch (e) {
              setProblem(e instanceof BadMessage ? e.type : m.type)
              return old
            }
          })
        },
        revoked: () => void forget(true),
      },
    )
    linkRef.current = l
    if (AppState.currentState !== 'background') l.start()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') l.start()
      else if (s === 'background') {
        l.stop()
        live.closed()
        rooms.stop()
        drafts.save()
        // The lists stop at the time the app went to the background.
        setSeenAt((at) => at ?? Date.now())
      }
    })
    return () => {
      current = false
      outbox.stop()
      sub.remove()
      l.stop()
      live.closed()
      rooms.stop()
      linkRef.current = undefined
      reloadRef.current = undefined
    }
  }, [credentials, forget, live, rooms, outbox])

  const switchTo = useCallback(
    (candidate: Credentials) => {
      if (!credentials) return
      live.clear()
      rooms.clear()
      uploads.clear()
      setLists(EMPTY)
      setSeenAt(undefined)
      setProblem(undefined)
      setPhase({ kind: 'connecting' })
      setAlternates([...alternates.filter((c) => c !== candidate), credentials])
      setSession({ kind: 'paired', credentials: candidate })
    },
    [credentials, alternates, live, rooms],
  )
  useAlternate(phase, credentials, alternates, outbox, linkRef, switchTo, edits)

  const manage = useCallback(
    () =>
      registrations(credentials, alternates, setAlternates, () => {
        const link = linkRef.current
        const version = ++edits.current
        return () => linkRef.current === link && edits.current === version
      }),
    [credentials, alternates],
  )

  const value = useMemo<Connection>(
    () => ({
      session,
      phase,
      lists,
      ...(seenAt === undefined ? {} : { seenAt }),
      ...(problem === undefined ? {} : { problem }),
      alternates: alternates.map((c) => c.origin),
      addComputer: (target, name) => manage().addComputer(target, name),
      removeComputer: (origin) => manage().removeComputer(origin),
      pair: async (target, name) => {
        const c = await claim(fetch, target, name)
        clearOutbox()
        await deviceVault.save(c)
        setAlternates([])
        setSession({ kind: 'paired', credentials: c })
      },
      leave: async () => {
        if (!credentials) return true
        edits.current++
        // Disconnect first, so the server closing the connection on removal is not taken as someone else removing it.
        outbox.stop()
        linkRef.current?.stop()
        const told = (await Promise.allSettled([credentials, ...alternates].map((c) => unpair(fetch, c)))).every(
          (x) => x.status === 'fulfilled',
        )
        await forget(false)
        return told
      },
      retry: () => linkRef.current?.retryNow(),
      reload: (hostId) => reloadRef.current?.(hostId) ?? Promise.resolve(),
      live,
      rooms,
      outbox,
    }),
    [session, phase, lists, seenAt, problem, credentials, forget, live, rooms, outbox, alternates, manage],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}
