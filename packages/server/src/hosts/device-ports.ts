import type { LocalProjects } from '../projects/local-projects.js'
import type { Session } from '@pitter/daemon/protocol'
import type { Store } from '../storage/store.js'
import { localUsage } from './local-usage.js'
import { localSpeech } from './local-speech.js'
import { localMachine } from './local-machine.js'

export function devicePorts(store: Store, projects: LocalProjects, terminals: () => Promise<Session[]>) {
  const speech = localSpeech(store, projects)
  return { speech, machine: localMachine(terminals), usage: localUsage(store) }
}
