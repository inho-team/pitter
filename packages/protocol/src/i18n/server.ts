import { agents } from './server/agents.js'
import { connections } from './server/connections.js'
import { devices } from './server/devices.js'
import { tasks } from './server/tasks.js'

// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const serverKorean: [en: string, ko: string][] = [...agents, ...connections, ...devices, ...tasks]
