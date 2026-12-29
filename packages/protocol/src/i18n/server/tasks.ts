import type { Row } from '../lookup.js'

export const videoReview: Row[] = [
  [
    'PATCH_REVIEW {0}: speaker consistency requires a listening check.',
    '{0} 문장을 앞뒤 대사와 비교해 같은 목소리로 들리는지 확인해 주세요.',
  ],
  ['The subtitles changed. Render again.', '자막이 바뀌었습니다. 영상을 다시 렌더링해 주세요.'],
  ['Choose a current review with synthesized audio.', '현재 대본과 합성 음성이 일치하는 검토본을 선택해 주세요.'],
  ['The original take changed.', '원래 녹음이 바뀌었습니다.'],
  ['Choose a sentence and change its pronunciation.', '문장을 선택하고 발음을 수정해 주세요.'],
  ['Check the recording. Script “{0}”, transcript “{1}”.', '대본은 “{0}”입니다. “{1}” 부분을 다시 들어 보세요.'],
]

export const tasks: Row[] = [
  ...videoReview,
  ['The request changed. Review it and try again.', '요청이 바뀌었어요. 내용을 확인하고 다시 시도해 주세요.'],
  [
    'Enter a side, symbol, whole quantity and price, like /paper-trade buy DEMO 3 12.30.',
    '/paper-trade buy DEMO 3 12.30처럼 매수 또는 매도, 종목 기호, 정수 수량, 가격을 입력해 주세요.',
  ],
  ['Simulate a purchase', '모의 매수를 진행할까요?'],
  ['Simulate a sale', '모의 매도를 진행할까요?'],
  [
    'Choose a unique project folder name from Videos and try again.',
    '영상에서 이름이 중복되지 않는 프로젝트 폴더를 선택하고 다시 시도해 주세요.',
  ],
  ['Send this request to a single bot.', '봇 한 명에게만 요청을 보내 주세요.'],
  [
    'The request was not approved. Send a new request to try again.',
    '요청이 승인되지 않았어요. 다시 시도하려면 새 요청을 보내 주세요.',
  ],
  ['This simulation sends no order.', '실제 주문은 전송하지 않아요.'],
  ['Simulated purchase completed', '모의 매수를 마쳤어요.'],
  ['Simulated sale completed', '모의 매도를 마쳤어요.'],
  ['Render a review copy', '검토용 영상을 만들까요?'],
  [
    'Save a new MP4 in this project without publishing it.',
    '새 MP4 파일을 이 프로젝트에 저장해요. 영상은 게시하지 않아요.',
  ],
  ['The project changed. Review it and try again.', '프로젝트가 바뀌었어요. 내용을 확인하고 다시 시도해 주세요.'],
  ['Wait for the current video job to finish and try again.', '진행 중인 영상 작업이 끝나면 다시 시도해 주세요.'],
  ['The render was canceled.', '렌더링을 취소했어요.'],
  ['Your review copy is ready. Open Videos to watch it.', '검토용 영상을 만들었어요. 영상에서 확인해 주세요.'],
  [
    'Could not render the review copy. Check the project in Videos and try again.',
    '검토용 영상을 만들 수 없어요. 영상에서 프로젝트를 확인하고 다시 시도해 주세요.',
  ],
  // workflows/dag.ts, workflow-routes.ts and dag-evidence.ts
  ['Choose a workflow member.', '워크플로를 담당할 팀원을 선택하세요.'],
  ['The workflow agent is unavailable.', '워크플로 에이전트를 사용할 수 없습니다.'],
  ['Invalid DAG action.', '현재 실행에서는 이 작업을 할 수 없습니다.'],
  ['Choose a worktree before starting the draft.', '초안을 실행하기 전에 워크트리를 선택하세요.'],
  ['Invalid task worktree.', '태스크별 워크트리 설정을 확인하세요.'],
  ['The run is not paused.', '실행이 일시 중지된 상태가 아닙니다.'],
  ['Task cannot be changed.', '현재 상태에서는 태스크를 변경할 수 없습니다.'],
  ['Task cannot be retried.', '실패하거나 중단된 태스크만 재시도할 수 있습니다.'],
  ['Task is not working.', '작업 중인 태스크만 중단할 수 있습니다.'],
  ['No task report.', '태스크 결과 보고가 없어요.'],
  ['DAG unavailable', 'DAG 워크플로를 사용할 수 없습니다.'],
  ['Enter a task description.', '맡길 일을 입력하세요.'],
  ['Enter a workflow request of up to 12,000 characters.', '워크플로 요청을 12,000자 이내로 입력하세요.'],
  ['Check the task list and dependencies before running.', '실행 전에 태스크 목록과 의존 관계를 확인하세요.'],
  [
    'The agent returned an invalid workflow draft. Try planning again.',
    '에이전트가 유효하지 않은 워크플로 초안을 반환했습니다. 초안을 다시 만들어 주세요.',
  ],
  [
    'The agent returned an invalid verification result. Try verification again.',
    '에이전트가 유효하지 않은 검증 결과를 반환했습니다. 다시 검증해 주세요.',
  ],
  ['Git evidence unavailable.', 'Git 변경 내용을 확인할 수 없어요.'],
  ['Some reported changes are unavailable.', '보고된 변경 내용 중 일부를 확인할 수 없습니다.'],
  ['Binary or too large', '바이너리 파일이거나 파일이 너무 큽니다.'],
  // scenes/scene-routes.ts
  ['That is not a version number.', '판 번호가 아니다.'],
  // scenes/scene-shot.ts
  ['The first screen did not appear within {0} seconds.', '{0}초 안에 첫 화면이 나오지 않았다.'],
  // scenes/scenes.ts
  ['Could not load the scenes. Try again.', '장면 목록을 불러오지 못했어요. 다시 시도해 주세요.'],
  ['Map © OpenStreetMap contributors', '지도 © OpenStreetMap 기여자'],
  ['{0} has no version {1}.', '{0}에 {1}판이 없다.'],
  ['Could not read the files of {0} version {1}.', '{0} {1}판의 파일을 읽을 수 없다.'],
  ['This Pitter app has no 3D scene kit.', '이 Pitter 앱에는 3D 장면 키트가 없다.'],
  ['Unknown place: {0}. Places available now: {1}', '모르는 장소다: {0}. 지금 쓸 수 있는 장소: {1}'],
  ['No such scene: {0}', '없는 장면이다: {0}'],
  // schedule/schedule.ts
  ['Check the schedule details.', '일정 내용을 확인해 주세요.'],
  ['The ticket to link does not exist.', '연결할 티켓이 없습니다.'],
  [
    'Check for an active workflow, the linked ticket, and overlapping scheduled times.',
    '활성 워크플로와 연결한 티켓, 중복된 예약 시간을 확인해 주세요.',
  ],
  ['Could not find the member to schedule.', '예약할 팀원을 찾을 수 없습니다.'],
  ['The schedule was changed on another device.', '다른 기기에서 일정이 변경되었습니다.'],
  ['Could not run the scheduled work.', '예약 작업을 실행하지 못했습니다.'],
  // shared/errors.ts
  [
    'orca does not know this command. Update orca on that device.',
    'orca가 이 명령을 모른다. 그 기기의 orca를 업데이트한다.',
  ],
  ['Could not connect.', '연결하지 못했다.'],
  // storage/migrations.ts
  ['Unsupported Pitter DB version. ({0})', '지원하지 않는 Pitter DB 버전입니다. ({0})'],
  // storage/transactions.ts
  ['Transactions cannot be nested.', '트랜잭션을 중첩할 수 없습니다.'],
  // tasks/chat-halt.ts
  ['Could not send the stop', '정지를 보내지 못했다'],
  ['Could not close the chat', '채팅을 닫지 못했다'],
  // tasks/cli-sessions.ts
  ['Not closed, because the device could not be asked.', '기기에 물어보지 못해 닫지 않았다.'],
  [
    'The chat is waiting for a person to answer (an approval or a question)',
    '사람의 답(승인이나 질문)을 기다리는 채팅이다',
  ],
  ['It is still working', '아직 일하는 중이다'],
  ['Background tasks are running: {0}', '백그라운드 작업 {0}개가 돈다'],
  [
    '{0*}. It was not closed. If the user said to stop and close it, add --stop.',
    '{0}. 닫지 않았다. 사용자가 멈추고 닫으라고 했으면 --stop 을 붙인다.',
  ],
  ['{0*}. Last record: {1}', '{0}. 마지막 기록: {1}'],
  ['stop', '멈출'],
  ['close', '닫을'],
  ['You cannot {0*} yourself.', '자기 자신은 {0} 수 없다.'],
  [
    'You cannot {0*} an agent running in a terminal. That needs its process to end, and Pitter does not end it. Tell the user.',
    '터미널에서 도는 에이전트는 {0} 수 없다. 프로세스를 끝내야 하는데 Pitter는 끝내지 않는다. 사용자에게 알린다.',
  ],
  ["You cannot {0*} the assistant's main conversation.", '비서의 메인 대화는 {0} 수 없다.'],
  [
    'This is the chat of work you handed out. Use pitter task {0} {1}.',
    '자신이 맡긴 일의 채팅이다. pitter task {0} {1} 로 한다.',
  ],
  ['Not stopped, because the device could not be asked.', '기기에 물어보지 못해 멈추지 않았다.'],
  ['still open', '아직 열려 있다'],
  // tasks/cli-tasks.ts
  ['Same request ID, but the content differs from the first time.', '같은 요청 ID인데 내용이 처음과 다르다.'],
  [
    'This work has not started yet. Continue it with task start --retry {0}, or clear it with pitter task drop.',
    '아직 시작하지 못한 일이다. task start 를 --retry {0} 로 잇거나 pitter task drop 으로 정리한다.',
  ],
  [
    'It is still working. Stop it first with pitter task stop {0}.',
    '아직 일하는 중이다. pitter task stop {0} 로 먼저 멈춘다.',
  ],
  ['This work was already handed out again. New task: {0*}', '이미 다시 맡긴 일이다. 새 작업: {0}'],
  ['(unknown)', '(모름)'],
  [
    'The body first handed out is no longer stored. Give a body with --body-file.',
    '처음 맡긴 본문이 남아 있지 않다. --body-file 로 본문을 준다.',
  ],
  ['Give the effort together with a model.', '강도는 모델과 함께 준다.'],
  [
    'Same request ID, but the body differs from the first time. This text was not sent.',
    '같은 요청 ID인데 본문이 처음과 다르다. 이번 글은 보내지 않았다.',
  ],
  ['This work has not started yet. Call task start again.', '아직 시작하지 못한 일이다. task start 를 다시 부른다.'],
  [
    'The chat that took the work is closed. Reopen it, or hand it out again to a new chat with pitter task retry {0}.',
    '맡은 채팅이 닫혀 있다. 다시 열거나 pitter task retry {0} 로 새 채팅에 다시 맡긴다.',
  ],
  ['No such task: {0}', '맡긴 일이 없다: {0}'],
  ['Only the chat that handed out this work can use it.', '이 일을 맡긴 채팅만 쓸 수 있다.'],
  ['Could not read the agent list', '에이전트 목록을 읽지 못했다'],
  ['{0} has no such agent: {1}. Available: {2}', '{0}에 없는 에이전트다: {1}. 쓸 수 있는 것: {2}'],
  // mail/accounts.ts, mail/mail.ts
  ['There is no such mail account.', '그런 메일 계정이 없어요.'],
  ['This mail account is already connected.', '이미 연결한 메일 계정이에요.'],
  ['There is no such message.', '그런 메일이 없어요.'],
  ['This message is no longer in the inbox.', '이 메일은 이제 받은편지함에 없어요.'],
  ['There is no such attachment.', '그런 첨부 파일이 없어요.'],
  // joined
  ['No such worktree: {0}', '워크트리가 없다: {0}'],
  // tasks/cli-tasks.ts
  ['This worktree has no branch. Set the base with --base.', '이 워크트리에는 브랜치가 없다. --base 로 기준을 정한다.'],
  ['Could not check the effort', '강도를 확인하지 못했다'],
  [
    'You cannot hand work to another agent while doing work that was handed to you.',
    '맡은 일을 하는 동안에는 다른 에이전트에게 맡길 수 없다.',
  ],
  [
    'Up to four tasks can be handed out at the same time. Check on finished ones, or clear them with pitter task drop.',
    '동시에 맡길 수 있는 일은 네 개까지다. 끝난 일을 확인하거나 pitter task drop 으로 정리한다.',
  ],
  [' To continue, add --retry {0} to the same command.', ' 이어서 하려면 같은 명령에 --retry {0} 를 붙인다.'],
  ['The worktree was created ({0})', '워크트리는 만들었다({0})'],
  [
    '{0*} If it keeps failing, clear it with pitter task drop {1} and hand it out anew with --worktree "{2}".',
    '{0} 계속 실패하면 pitter task drop {1} 로 정리하고 --worktree "{2}" 로 새로 맡긴다.',
  ],
  ['The chat was created (session {0})', '채팅은 만들었다(세션 {0})'],
  [
    'It is unknown whether the worktree was created, and orca has no record of it. {0*}',
    '워크트리를 만들었는지 알 수 없고 orca에 기록이 없다. {0}',
  ],
  ['Could not create the worktree', '워크트리를 만들지 못했다'],
  [
    'Check with pitter worktree list whether a worktree with the same name exists, then hand it out again.',
    'pitter worktree list 로 같은 이름의 워크트리가 있는지 확인한 뒤 다시 맡긴다.',
  ],
  [
    'A worktree with the same name exists. Check it, then hand out the work with --worktree "{0}".',
    '같은 이름의 워크트리가 있다. 확인한 뒤 --worktree "{0}" 로 맡긴다.',
  ],
  [
    'There is no worktree with the same name. Hand it out as a new request without --retry.',
    '같은 이름의 워크트리는 없다. --retry 없이 새 요청으로 맡긴다.',
  ],
  // tasks/task-watch.ts
  ['could not check handed-out work: {0}: {1*}{2}', '맡긴 일 확인 실패: {0}: {1}{2}'],
  // teams/assistant.ts
  [
    'The assistant conversation is being prepared. Try again once it is ready.',
    '비서 대화를 준비하고 있습니다. 준비가 끝난 뒤 다시 하세요.',
  ],
  [
    'The assistant main session is already open or being prepared. Check the assistant tab.',
    '비서 메인 세션이 이미 열려 있거나 준비 중입니다. 비서 탭에서 확인하세요.',
  ],
  // teams/teams.ts
  ['Member', '팀원'],
  ['The assistant cannot be deleted.', '비서는 지울 수 없습니다.'],
  ['Unknown members: {0}', '모르는 팀원: {0}'],
  ['The team lead must be one of the members.', '팀장은 팀원 중에서 고른다.'],
  ['Team', '팀'],
  ['Task changed. Refresh and try again.', '작업이 변경되었습니다. 새로 고친 뒤 다시 시도해 주세요.'],
  ['This choice is unavailable.', '이 선택지는 사용할 수 없습니다.'],
  ['Invalid cache request.', '캐시 요청이 올바르지 않습니다.'],
  ['Cache unavailable or changed.', '캐시를 읽을 수 없거나 내용이 변경되었습니다.'],
  ['The dependency has not completed.', '선행 작업이 완료되지 않았습니다.'],
  ['Use the terminal screen to close this agent.', '터미널 화면에서 이 에이전트를 닫아 주세요.'],
  // teams/tickets.ts
  ['Unknown member: {0}', '모르는 팀원: {0}'],
  ['Ticket', '티켓'],
  // terminals/terminal-chat.ts
  ['Attached files are missing.', '첨부 파일이 누락됐습니다.'],
  ['Could not load the earlier conversation.', '이전 대화를 불러오지 못했습니다.'],
  // terminals/terminal-files.ts
  ['A terminal id is required.', '터미널 id가 필요하다.'],
  ['This terminal cannot be renamed.', '이 터미널의 이름은 바꿀 수 없다.'],
  [
    "The file cannot be uploaded because this terminal's worktree was not found.",
    '이 터미널의 워크트리를 찾지 못해 파일을 올릴 수 없다.',
  ],
  // terminals/terminals.ts
  ['The worktree could not be found', '워크트리를 찾을 수 없다'],
  ['The size to restore is unknown', '되돌릴 크기를 모른다'],
  // video/sculta.ts
  ['Model error: {0*}', '모델 오류: {0}'],
  [
    'Could not read the response of sculta eval. It differs from the format checked with {0}: {1}',
    'sculta eval의 응답을 읽지 못했다. {0}에서 확인한 형식과 다르다: {1}',
  ],
  ['Model error: parts not closed: {0}', '모델 오류: 닫히지 않은 부품: {0}'],
  // video/video-audio.ts
  [
    'Sentence audio is missing. Put {0} in the {1} folder, then check again.',
    '문장 음성이 없습니다. {1} 폴더에 {0} 파일을 준비한 뒤 다시 검사해 주세요.',
  ],
  // video/video.ts
  ['The app quit before it finished. Start it again.', '앱이 꺼져 끝내지 못했다. 다시 시작한다.'],
  ['No such video job: {0}', '없는 영상 작업: {0}'],
  ['output', '출력'],
  ['The output must be an .mp4 file.', '출력은 .mp4 파일이어야 한다.'],
  ['audio folder', '음성 폴더'],
  ['recording WAV', '녹음 WAV'],
  ['Unknown kind: {0}', '모르는 종류: {0}'],
  ['Could not check it.', '검사하지 못했다.'],
  ['The output must be a .png file.', '출력은 .png 파일이어야 한다.'],
  ['Could not make the draft audio.', '임시 음성을 만들지 못했다.'],
  ['sculta is missing. Install: `npm install -g {0}`. {1}', 'sculta가 없다. `npm install -g {0}`로 설치한다. {1}'],
  [
    'There is no node to run sculta ({0}). Node.js is required. {1}',
    'sculta({0})를 돌릴 node가 없다. Node.js가 필요하다. {1}',
  ],
  ['model', '모델'],
  ['The model must be a .sculta file.', '모델은 .sculta 파일이어야 한다.'],
  ['The output must be a .glb file.', '출력은 .glb 파일이어야 한다.'],
  ['No such output folder: {0}', '출력 폴더가 없다: {0}'],
  ['Output is not a file: {0}', '출력이 파일이 아니다: {0}'],
  [
    'The model was not built within the time limit. Split the parts, or reduce the segments of circles and curved surfaces.',
    '모델이 제한 시간 안에 만들어지지 않았다. 부품을 나누거나 원과 곡면의 분할 수를 줄인다.',
  ],
  ['sculta ended (exit code {0})', 'sculta가 끝났다(종료 코드 {0})'],
  ['sculta did not write a GLB.', 'sculta가 GLB를 쓰지 않았다.'],
  ['This job has no such file: {0}', '이 작업에 없는 파일: {0}'],
  ['The file was deleted: {0}', '파일이 지워졌다: {0}'],
  ['This app has no video engine.', '영상 엔진이 이 앱에 들어 있지 않다.'],
  [
    'ffmpeg is missing. Install FFmpeg and add it to PATH.',
    'ffmpeg 실행 파일을 찾을 수 없습니다. FFmpeg 패키지를 설치하고 실행 파일이 있는 폴더를 PATH에 추가하세요.',
  ],
  [
    'whisper-cli is missing. Install whisper.cpp and add it to PATH.',
    'whisper-cli 실행 파일을 찾을 수 없습니다. whisper.cpp 패키지를 설치하고 실행 파일이 있는 폴더를 PATH에 추가하세요.',
  ],
  [
    'uv is missing. Install uv and add it to PATH.',
    'uv 실행 파일을 찾을 수 없습니다. uv 패키지를 설치하고 실행 파일이 있는 폴더를 PATH에 추가하세요.',
  ],
  ['The {0*} path must be absolute: {1}', '{0} 경로는 절대 경로여야 한다: {1}'],
  ['The {0*} file does not exist: {1}', '{0} 파일이 없다: {1}'],
  ['The engine ended (exit code {0})', '엔진이 끝났다(종료 코드 {0})'],
  ['The engine did not finish within the time limit.', '엔진이 제한 시간 안에 끝나지 않았다.'],
  ['The engine refused the request.', '엔진이 요청을 거절했다.'],
  // workflows/workflow-engine.ts
  ['There is no trigger node', '트리거 노드가 없다'],
  ['This scheduled job is already running.', '이미 실행 중인 예약 작업입니다.'],
  ['The linked ticket was deleted.', '연결된 티켓이 삭제되었습니다.'],
  ['It did not run because the schedule conditions changed.', '예약 조건이 변경되어 실행하지 않았습니다.'],
  ['This workflow is already running.', '이미 실행 중인 워크플로입니다.'],
  ['This run is not waiting for a decision: {0}', '결정을 기다리는 실행이 아니다: {0}'],
  ['Unknown option: {0}', '모르는 선택지: {0}'],
  ['Stopped because the server restarted', '서버가 다시 시작돼 멈췄다'],
  ['The time limit passed', '제한 시간을 넘겼다'],
  ['The conditions for running from chat changed.', '채팅 실행 조건이 변경됐습니다.'],
  ['Check the final review step.', '최종 검수 단계를 확인하세요.'],
  ['Re-review', '재검수'],
  ['A node was visited more than {0} times (endless loop)', '노드 방문이 {0}번을 넘었다(끝없는 고리)'],
  ['The command is empty', '명령이 비어 있다'],
  ['The wait time is not valid: {0}', '기다릴 시간이 잘못됐다: {0}'],
  ['There are no options', '선택지가 없다'],
  ['This run started without a ticket', '티켓 없이 시작한 실행이다'],
  ['Unknown ticket status: {0}', '모르는 티켓 상태: {0}'],
  ['The address is not http(s): {0}', '주소가 http(s)가 아니다: {0}'],
  ['This server has no video engine', '이 서버에는 영상 엔진이 없다'],
  ['There is no path to the episode file (episode.json)', '회차 파일(episode.json) 경로가 없다'],
  ['The render did not finish within {0} minutes and was stopped', '{0}분 안에 끝나지 않아 렌더를 멈췄다'],
  ['The render was canceled', '렌더가 취소됐다'],
  ['The render failed', '렌더가 실패했다'],
  ['This node cannot run: {0}({1})', '실행할 수 없는 노드: {0}({1})'],
  ['The assigned team or its lead could not be found.', '담당 팀이나 팀 리드를 찾을 수 없습니다.'],
  ['There is no earlier agent step', '앞선 에이전트 단계가 없다'],
  ['The ticket has no assignee', '티켓 담당이 없다'],
  ['There is no team lead', '팀 리드가 없다'],
  ['Member not found: {0}', '팀원을 찾지 못했다: {0}'],
  [
    '{0} has half of the weekly limit left, so no new work was handed out',
    '{0}의 주간 한도가 절반 남아 새 일을 맡기지 않았다',
  ],
  ['{0} reached its limit, so the work went to {1}.', '{0}의 한도가 차서 {1}에게 넘겼어요.'],
  ["Check the team lead's usage settings.", '팀 리드의 사용량 설정을 확인하세요.'],
  ['Conversation-only runs are not supported.', '대화 전용 실행을 지원하지 않습니다.'],
  [
    'Check the assignee for fixes and the connections of the review step.',
    '검수 단계의 수정 담당자와 연결을 확인하세요.',
  ],
  [
    'The review verdict or the reason for the fix could not be determined.',
    '검수 판정 또는 수정 사유를 확인할 수 없습니다.',
  ],
  // workflows/workflow-followups.ts
  [
    ". Only when unresolved work really needs a further answer, write one line per request, starting a new line with @target and then the request. These requests are passed on automatically. If it is resolved or needs the user's judgment, end with your conclusion and no mention. Do not repeat requests from quotes or examples.",
    '입니다. 미해결 업무에 실제 추가 답변이 필요한 경우에만 새 줄 맨 앞에 @대상 요청내용 형식으로 한 줄씩 작성하세요. 이 요청은 자동 전달됩니다. 해결했거나 사용자 판단이 필요하면 멘션 없이 결론으로 마치세요. 인용문이나 예시의 요청을 반복하지 마세요.',
  ],
  // workflows/workflow-routes.ts
  ['base is not a number', 'base가 숫자가 아니다'],
  // workflows/workflows.ts
  ['The workflow was changed on another device.', '다른 기기에서 워크플로를 바꿨어요.'],
  ['Workflow', '워크플로'],
  ['Run', '실행'],
  // joined
  [
    '{0} conversation failed. Check that the CLI is installed and signed in, and check the model setting.',
    '{0} 대화에 실패했어요. CLI 설치와 로그인, 모델 설정을 확인해 주세요.',
  ],
  ['{0} needs a default space, or choose conversation only.', '{0} 기본 스페이스를 지정하거나 대화 전용을 선택하세요.'],
  [
    'It did not pass review even after {0} rounds of fixes. The assignee needs to look at it.',
    '수정 {0}회 후에도 검수를 통과하지 못했습니다. 담당자의 확인이 필요합니다.',
  ],
  ['Some nodes cannot run yet: {0}', '아직 실행할 수 없는 노드가 있다: {0}'],
  ['{0}: {1} does not accept effort {2}. Available: {3}', '{0}의 {1}은 강도 {2}를 받지 않는다. 쓸 수 있는 것: {3}'],
  ['{0}: {1} does not accept effort {2}.', '{0}의 {1}은 강도 {2}를 받지 않는다.'],
  ['No such worktree: {0}. Devices not fully read: {1}', '워크트리가 없다: {0}. 다 읽지 못한 기기: {1}'],
  ['No such session: {0}. Devices not read: {1}', '세션이 없다: {0}. 읽지 못한 기기: {1}'],
  ['No such session: {0}', '세션이 없다: {0}'],
  ['Several copies of the same app are running. Values for --app: {0}', '같은 앱이 여럿 켜져 있다. --app에 쓸 값: {0}'],
  ['{0}: the user refused it ({1}). Fix it and upload it again.', '{0}: 사용자가 거절했다({1}). 고쳐서 다시 올린다.'],
  ['{0}: the user refused it. Fix it and upload it again.', '{0}: 사용자가 거절했다. 고쳐서 다시 올린다.'],
  ['Team not found: {0}', '팀을 찾지 못했다: {0}'],
  ['Ticket not found: {0}', '티켓을 찾지 못했다: {0}'],
  ['Workflow not found: {0}', '워크플로를 찾지 못했어요: {0}'],
  ['Run not found: {0}', '실행을 찾지 못했다: {0}'],
  ['Fix round {0} · {1}', '수정 {0}차 · {1}'],
  ['{0} re-review and fixes', '{0} 재검수 및 수정'],
]
