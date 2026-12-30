import type { LocalProjects } from '../projects/local-projects.js'
import type { Session } from '@pitter/daemon/protocol'
import type { Store } from '../storage/store.js'
import type { OrcaConnection } from '../orca/client.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { bindRemote } from '../projects/project-ports.js'
import { localUsage } from './local-usage.js'
import { localSpeech } from './local-speech.js'
import { localMachine } from './local-machine.js'

export function devicePorts(store: Store, projects: LocalProjects, terminals: () => Promise<Session[]>) {
  const speech = localSpeech(store, projects)
  return { conn: undefined, speech, machine: localMachine(terminals), usage: localUsage(store) }
}
export function pairedPorts(conn: OrcaConnection, deps: OrcaDeps) {
  return {
    conn,
    speech: bindRemote(conn, deps.speech),
    usage: bindRemote(conn, deps.usage),
    machine: bindRemote(conn, deps.machine),
  }
}
