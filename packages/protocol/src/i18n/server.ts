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
  [
    'A saved setting could not be read. Choose it again in Settings.',
    '저장된 설정을 읽을 수 없습니다. 설정에서 다시 선택하세요.',
  ],
  [
    'Usage limits could not be read. Choose them again in Settings.',
    '사용량 한도 설정을 읽을 수 없습니다. 설정에서 다시 선택하세요.',
  ],
  [
    'The app rules could not be read. Choose them again in Settings.',
    '앱 규칙을 읽을 수 없습니다. 설정에서 다시 선택하세요.',
  ],
  [
    'The task limits of this chat could not be read. Ask the user to set them again.',
    '이 대화의 작업 위임 한도를 읽을 수 없습니다. 한도를 다시 설정하세요.',
  ],
  [
    'The PIN could not be read. Remove it in Pitter on the server computer.',
    'PIN을 읽을 수 없습니다. 서버 컴퓨터의 Pitter에서 PIN을 삭제하세요.',
  ],
  ['Share source lines with the local command', '이 컴퓨터의 도구에 코드 일부 공유'],
  ['Share up to 21 lines near line {0}.', '{0}행 앞뒤로 최대 21행을 공유합니다.'],
  ['Apply the proposed change', '제안한 변경 적용'],
  ['Record requests in this tab', '이 탭의 요청 기록'],
  ['Stop recording and share requests', '기록 중지 및 요청 공유'],
  ['Share recorded requests', '기록한 요청 공유'],
  [
    'The local command can see sites, methods, response codes and timings.',
    '이 컴퓨터의 도구에 사이트, 요청 방식, 응답 코드와 소요 시간을 공유합니다.',
  ],
  [
    'Run this project and share debugging details with local tools',
    '프로젝트 실행 및 이 컴퓨터의 도구에 로그와 변수 공유',
  ],
  ['Check the run options and try again.', '실행 설정을 확인하고 다시 시도하세요.'],
  ['The request was not approved. Try again in Pitter.', '요청을 승인하지 않았습니다. Pitter에서 다시 시도하세요.'],
  [
    'Refresh the project and check the selected file or run.',
    '프로젝트를 새로 고친 뒤 선택한 파일이나 실행 기록을 확인하세요.',
  ],
  [
    'Python debugging failed. Check that Python and debugpy are installed and try again.',
    'Python과 debugpy를 설치했는지 확인한 뒤 다시 실행하세요.',
  ],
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
