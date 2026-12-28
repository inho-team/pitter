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
  ['Terminal notes require a connected daemon.', '터미널 노트를 사용하려면 백그라운드 앱에 연결해야 합니다.'],
  [
    'Choose a running parent agent in this worktree without a cycle or more than four levels.',
    '이 워크트리에서 실행 중인 부모 에이전트를 선택하세요. 순환 관계는 만들 수 없으며 깊이는 4단계까지 허용됩니다.',
  ],
  ['Terminal history is unavailable.', '터미널 기록을 읽을 수 없습니다.'],
  ['Confirm the local game operation.', '로컬 게임 작업을 승인해 주세요.'],
  ['Running the local game operation.', '로컬 게임 작업을 실행하고 있습니다.'],
  ['Local game operation finished.', '로컬 게임 작업을 마쳤습니다.'],
  ['Local game operation failed.', '로컬 게임 작업에 실패했습니다.'],
]
