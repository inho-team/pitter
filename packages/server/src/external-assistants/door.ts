import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getRequestListener } from '@hono/node-server'
import type { Hono } from 'hono'
import { funnelTarget, type Funnel, type Tailscale } from '../remote/tailscale.js'
import { httpTimeouts } from '../shared/http-timeouts.js'
import { isOn } from '../storage/settings.js'
import type { Store } from '../storage/store.js'

/** The switch in Settings. */
const ENABLED = 'assistantAccess'
/** Where the entry that Pitter made points. An entry pointing anywhere else belongs to someone else. */
const PUBLISHED = 'assistantFunnel'

/** The door cannot open. The message is for the person. */
class DoorProblem extends Error {}

export type DoorOptions = {
  store: Store
  tailscale: Tailscale
  funnel: Funnel
  /** The port of earlier versions. Only an entry they left behind is removed from it. */
  oldFunnel: Funnel
  /** Local port. Default 47804; 0 for a free port. */
  port: number
  retryMs: number
  app: Hono
  /** Some assistant is connected. */
  needed(): boolean
  log(line: string): void
}

/**
 * The door where connected assistants come in from the internet. It has a listener of its own, so nothing else of
 * Pitter can be reached through it. It is open only while the switch is on and an assistant is connected.
 */
export class AssistantDoor {
  /** The public address while assistants can reach it. */
  address: string | undefined
  problem: string | undefined
  private listener: { port: number; close(): Promise<void> } | undefined
  private work: Promise<void> = Promise.resolve()
  private retry: ReturnType<typeof setTimeout> | undefined
  private closed = false

  constructor(private readonly o: DoorOptions) {}

  get listeningPort() {
    return this.listener?.port
  }

  get enabled(): boolean {
    return isOn(this.o.store, ENABLED)
  }

  async setEnabled(on: boolean): Promise<void> {
    this.o.store.setSetting(ENABLED, on)
    await this.sync()
  }

  /** Opens or closes the door to match the switch and the connections. Tailscale may start late, so it tries again. */
  sync(): Promise<void> {
    this.work = this.work.then(async () => {
      if (this.closed) return
      clearTimeout(this.retry)
      const before = this.problem
      try {
        if (this.enabled && this.o.needed()) await this.open()
        else await this.shut()
        this.problem = undefined
      } catch (e) {
        this.problem = e instanceof DoorProblem ? e.message : 'Could not reach Tailscale. Check that it is running.'
        if (this.problem !== before) this.o.log(`assistant access failed: ${(e as Error).message}`)
        await this.shut().catch(() => undefined)
        this.retry = setTimeout(() => void this.sync(), this.o.retryMs)
        this.retry.unref()
      }
    })
    return this.work
  }

  /** Server shutdown. The public address closes too, so it never leads to another program that takes the port. */
  async close(): Promise<void> {
    this.closed = true
    clearTimeout(this.retry)
    await this.work
    await this.shut().catch((e: Error) => this.o.log(`could not close the assistant address: ${e.message}`))
  }

  private async open(): Promise<void> {
    const { tailscale, funnel, store } = this.o
    const ts = await tailscale.status()
    if (!ts.ok && ts.reason === 'missing')
      throw new DoorProblem('Tailscale is not on this computer. Install it, sign in, then try again.')
    if (!ts.ok || ts.stopped)
      throw new DoorProblem('Tailscale is off or signed out on this computer. Turn it on and sign in.')
    await this.unpublish(this.o.oldFunnel)
    let entry = await this.ownEntry()
    this.listener ??= await this.listen()
    const target = funnelTarget(this.listener.port)
    if (entry && (entry.target !== target || !entry.public)) {
      await funnel.close()
      entry = undefined
    }
    if (!entry) {
      // Remember it first. If Pitter stops in between, the next run still knows the entry is its own.
      store.setSetting(PUBLISHED, target)
      await funnel.open(this.listener.port).catch((e: Error) => this.o.log(`tailscale funnel failed: ${e.message}`))
      const made = await this.ownEntry()
      if (made?.target !== target || !made.public)
        throw new DoorProblem(
          'Tailscale did not open the public address. Allow Funnel for this computer in your Tailscale settings.',
        )
    }
    if (this.address !== ts.url) this.o.log(`assistant access open: 127.0.0.1:${this.listener.port}`)
    this.address = ts.url
  }

  /** The entry Pitter made, or undefined when the port is free. Throws when anyone else holds it. */
  private async ownEntry() {
    const entry = await this.o.funnel.entry()
    if (entry && (entry === 'other' || entry.target !== this.o.store.getSetting(PUBLISHED, '')))
      throw new DoorProblem(
        'Another program on this computer already uses Tailscale port 443, which assistants need. Move it to another port, then try again.',
      )
    return entry
  }

  private async shut(): Promise<void> {
    this.address = undefined
    const { listener } = this
    this.listener = undefined
    await listener?.close()
    await this.unpublish(this.o.oldFunnel)
    await this.unpublish(this.o.funnel)
    if (this.o.store.getSetting(PUBLISHED, '')) this.o.store.setSetting(PUBLISHED, '')
  }

  /** Removes the entry Pitter made on this port. Anyone else's stays. */
  private async unpublish(funnel: Funnel): Promise<void> {
    const target = this.o.store.getSetting(PUBLISHED, '')
    if (!target) return
    const entry = await funnel.entry()
    if (entry && entry !== 'other' && entry.target === target) await funnel.close()
  }

  private async listen() {
    // Without an upgrade handler, a WebSocket request is an ordinary request for a path that does not exist.
    const server = createServer(httpTimeouts, getRequestListener(this.o.app.fetch))
    await new Promise<void>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) =>
        reject(
          e.code === 'EADDRINUSE'
            ? new DoorProblem(`Another program is using port ${this.o.port}. Close it, then try again.`)
            : e,
        ),
      )
      server.listen(this.o.port, '127.0.0.1', () => {
        server.removeAllListeners('error')
        resolve()
      })
    })
    return {
      port: (server.address() as AddressInfo).port,
      close: async () => {
        server.closeAllConnections()
        await new Promise<void>((r) => server.close(() => r()))
      },
    }
  }
}
