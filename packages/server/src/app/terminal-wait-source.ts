import { allow, type CliCaller } from '../callers/cli-caller.js'
import { only, type CliLookup } from '../callers/cli-lookup.js'
import type { SshTerminals } from '../connections/ssh-terminals.js'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import { LookupError } from '../shared/errors.js'
import { bareTerminalId, isSshTerminal } from '../shared/terminal-id.js'
import type { TerminalRelay, Viewer } from '../terminals/terminal-relay.js'
import type { Subscribe } from '../cli/cli-terminal-wait.js'
import { CliTerminals } from '../cli/cli-terminals.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { Terminals } from '../terminals/terminals.js'

type WaitSources = { terminals: Terminals; relay: TerminalRelay; daemons: DaemonLinks; ssh: SshTerminals }

export function createCliTerminals(
  hosts: HostsService,
  lookup: CliLookup,
  deps: OrcaDeps,
  store: Store,
  log: (line: string) => void,
  sources: WaitSources,
) {
  return new CliTerminals(
    hosts,
    lookup,
    deps,
    store,
    log,
    undefined,
    undefined,
    (id, host, caller) => observeOwned(sources, lookup, id, host, caller),
    sources.terminals.drafts,
    async (id, host, caller, limit) => {
      const bare = bareTerminalId(id)
      const matches = lookup
        .pick(host)
        .filter((h) => sources.daemons.get(h.id)?.sessions.some((s) => s.id === bare))
        .map((h) => ({ hostId: h.id, host: h.name }))
      if (!matches.length) throw new LookupError(404, 'Terminal history is unavailable.')
      const at = only(matches, 'terminal')
      allow(caller, at)
      const history = await sources.daemons.get(at.hostId)!.history(bare, limit)
      return { ...at, id, ...history, screenUnavailable: false }
    },
  )
}

function observeOwned(
  { relay, daemons, ssh }: WaitSources,
  lookup: CliLookup,
  id: string,
  host: string | undefined,
  caller: CliCaller,
): Subscribe {
  const bare = bareTerminalId(id)
  const missing = () => new LookupError(404, `No live terminal: ${id}`)
  const target = () => {
    if (isSshTerminal(id)) {
      const t = ssh.list().find((t) => t.terminalId === id && (!host || host === t.hostId || host === t.connectionId))
      if (!t) throw missing()
      const at = { host: t.hostId, hostId: t.hostId }
      allow(caller, at)
      // CLI tokens do not carry a screen's production unlock grant.
      if (ssh.opener.production(t.connectionId))
        throw new LookupError(403, 'This SSH terminal requires an unlocked screen.')
      return at
    }
    const rows = lookup
      .pick(host)
      .filter((h) => daemons.get(h.id)?.sessions.some((s) => s.id === bare && s.alive))
      .map((h) => ({ hostId: h.id, host: h.name }))
    if (!rows.length) throw missing()
    const at = only(rows, 'terminal')
    allow(caller, at)
    return at
  }
  const { hostId } = target()
  const daemon = isSshTerminal(id) ? undefined : daemons.get(hostId)
  return (sink, failed) => {
    const status = () => sink.onState(daemon?.sessions.find((s) => s.id === bare)?.agent?.state)
    const viewer: Viewer = {
      bufferedAmount: () => 0,
      replay(snapshot, backlog) {
        // Apply historical data atomically. Intermediate screens and old output must not match.
        sink.onReplay?.(snapshot, backlog)
      },
      send(m) {
        if (m.type === 'terminal.snapshot') sink.onSnapshot(m)
        if (m.type === 'terminal.size') sink.onResize({ ...m, mode: 'krill' })
        if (m.type === 'terminal.data') sink.onData(m.data)
        if (m.type === 'terminal.ended') sink.onEnd({ reason: m.reason, exitCode: m.exitCode })
      },
    }
    if (daemon) {
      daemon.on('sessions', status)
      status()
    }
    void relay.attach(viewer, hostId, id, 80, 24).catch(failed)
    return () => {
      daemon?.off('sessions', status)
      relay.detach(viewer, hostId, id)
    }
  }
}
