import { agents } from './server/agents.js'
import { connections } from './server/connections.js'
import { devices } from './server/devices.js'
import { tasks } from './server/tasks.js'

// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const serverKorean: [en: string, ko: string][] = [
  ...agents,
  ...connections,
  ...devices,
  ...tasks,
  ['Confirm the local game operation.', '로컬 게임 작업을 승인해 주세요.'],
  ['Running the local game operation.', '로컬 게임 작업을 실행하고 있습니다.'],
  ['Local game operation finished.', '로컬 게임 작업을 마쳤습니다.'],
  ['Local game operation failed.', '로컬 게임 작업에 실패했습니다.'],
]
