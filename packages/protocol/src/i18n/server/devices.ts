import type { Row } from '../lookup.js'

export const devices: Row[] = [
  ['Change project defaults', '프로젝트 기본값 변경'],
  ['Share recent app logs', '앱 로그 공유'],
  ['This computer', '이 컴퓨터'],
  [
    'Share up to 100 recent app log lines with this chat. They may contain private information.',
    '최근 앱 로그를 최대 100줄까지 대화에 전달합니다. 개인 정보가 포함될 수 있습니다.',
  ],
  ['Change a draft', '초안 변경'],
  ['Reset a draft', '초안 초기화'],
  ['Change sleep prevention', '절전 방지 변경'],
  ['Change team settings', '팀 설정 변경'],
  ['Change bot settings', '봇 설정 변경'],

  ['Enter a device name and registration code.', '기기 이름과 등록 코드를 입력하세요.'],
  [
    'Could not link this device. Get a new code and try again.',
    '기기를 연결하지 못했습니다. 새 코드를 발급받고 다시 시도하세요.',
  ],
  ['This device is unavailable.', '이 기기를 사용할 수 없습니다. 연결 상태를 확인하세요.'],
  [
    'Quit Pitter on this computer after your tasks finish, then try again.',
    '작업이 끝나면 이 컴퓨터에서 Pitter를 종료하고 다시 시도하세요.',
  ],
  ['Check the device list before upgrading.', '업데이트하기 전에 기기 목록을 확인하세요.'],
  ['Choose this computer in Pitter settings.', 'Pitter 설정에서 이 컴퓨터를 선택하세요.'],
  [
    'App control is unavailable. Check the installation on this computer.',
    '앱을 제어할 수 없습니다. 이 컴퓨터에 Pitter가 제대로 설치됐는지 확인하세요.',
  ],
  [
    'App control is unavailable. Check the installation and permissions on this computer.',
    '앱을 제어할 수 없습니다. 이 컴퓨터에서 Pitter 설치 상태와 권한을 확인하세요.',
  ],
  ['Install AXe to control iOS simulators on this Mac.', '이 Mac에서 iOS 시뮬레이터를 제어하려면 AXe를 설치하세요.'],
  [
    'Could not verify the listener. Refresh the port list and try again.',
    '포트를 사용 중인 프로그램을 확인할 수 없습니다. 포트 목록을 새로 고친 뒤 다시 시도하세요.',
  ],
  [
    'Could not read the open ports. Check access on this device.',
    '열린 포트를 확인할 수 없습니다. 이 기기의 접근 권한을 확인하세요.',
  ],
  ['Update the agent on this device.', '이 기기에서 에이전트를 업데이트하세요.'],
  [
    'Git could not authenticate. Check your account and repository access, then try again.',
    'Git 인증에 실패했어요. 계정과 저장소 접근 권한을 확인하고 다시 시도하세요.',
  ],
  [
    'Review the remote changes and integrate them before pushing again.',
    '원격 변경 사항을 확인하고 반영한 다음 다시 푸시하세요.',
  ],
  ['Set your Git name and email before committing.', '커밋하기 전에 Git 사용자 이름과 이메일을 설정하세요.'],
  [
    'The commit did not finish. Review the project checks before trying again.',
    '커밋을 마치지 못했어요. 프로젝트 검사 결과를 확인하고 다시 시도하세요.',
  ],
  ['That branch already exists. Choose another name.', '이미 있는 브랜치예요. 다른 이름을 선택하세요.'],
  [
    'Git could not reach the server. Check your connection and try again.',
    'Git 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.',
  ],
  [
    'Committed locally, but the push did not finish. Check the remote branch before retrying the push.',
    '로컬에 커밋했지만 푸시를 마치지 못했어요. 원격 브랜치를 확인한 다음 다시 푸시하세요.',
  ],
  [
    'Committed locally, but the push failed. Check your repository access and retry the push.',
    '로컬에 커밋했지만 푸시에 실패했어요. 저장소 접근 권한을 확인하고 다시 푸시하세요.',
  ],
  [
    'Committed locally, but the push was rejected. Review the remote changes before pushing again.',
    '로컬에 커밋했지만 푸시가 거절됐어요. 원격 변경 사항을 확인하고 다시 푸시하세요.',
  ],
  [
    'Committed locally, but the push did not finish. Check your connection and the remote branch before retrying the push.',
    '로컬에 커밋했지만 푸시를 마치지 못했어요. 인터넷 연결과 원격 브랜치를 확인하고 다시 푸시하세요.',
  ],
  [
    'Could not finish the Git operation. Refresh the project and try again.',
    'Git 작업을 마치지 못했어요. 프로젝트를 새로고침하고 다시 시도하세요.',
  ],
  [
    'Close the terminal using this folder before removing it.',
    '폴더를 삭제하려면 이 폴더를 사용하는 터미널을 먼저 닫으세요.',
  ],
  [
    'Could not confirm the folder is idle. Check for running servers and terminals before trying again.',
    '폴더가 사용 중인지 확인하지 못했어요. 실행 중인 서버와 터미널을 확인하고 다시 시도하세요.',
  ],
  ['Choose a regular file inside the project folder.', '프로젝트 폴더 안에 있는 일반 파일을 선택하세요.'],
  [
    'Could not reach GitHub. Check the connection and try again.',
    'GitHub에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도하세요.',
  ],
  [
    'Review the masked report and confirm before submitting.',
    '민감한 정보를 가린 제보 내용을 확인하고 등록에 동의해 주세요.',
  ],
  ['Connect your GitHub account and review the report again.', 'GitHub 계정을 연결하고 제보 내용을 다시 확인하세요.'],
  [
    'This report was already submitted. Check GitHub before trying again.',
    '이미 보낸 제보입니다. 다시 시도하기 전에 GitHub에서 확인하세요.',
  ],
  [
    'You have reached the hourly report limit. Try again later.',
    '시간당 제보 한도에 도달했습니다. 잠시 후 다시 시도하세요.',
  ],
  ['Practice phone approval', '승인 연습'],
  ['Choose either answer on your phone.', '휴대폰에서 원하는 답을 선택하세요.'],
  [
    'This test does not run a task or change your permissions.',
    '연습에서는 작업을 실행하거나 권한을 변경하지 않습니다.',
  ],
  ['Answer the pending practice request first.', '먼저 대기 중인 연습 요청에 답하세요.'],
  // teams/maintenance.ts
  ['Memory notice expired.', '메모리 정리 알림이 만료되었습니다.'],
  ['Invalid bot folder.', '봇 폴더를 확인해 주세요.'],
  ['Invalid memory file.', '메모리 파일을 확인해 주세요.'],
  // design/design-check.ts
  ['UI check', 'UI 검사'],
  [
    'The page address changed while measuring. Check one size at a time, or leave out focus with --rule.',
    '재는 사이에 페이지의 주소가 바뀌었다. 크기를 하나씩 검사하거나 --rule로 focus를 뺀다.',
  ],
  // devices/device-errors.ts
  ["This device's screen format is not supported", '이 기기 화면 형식은 지원하지 않습니다'],
  ['Could not receive the device screen stream', '기기 화면 스트림을 받지 못했습니다'],
  ['Could not open the device screen', '기기 화면을 열지 못했습니다'],
  [
    'A real phone cannot be turned off here. Turn it off on the phone',
    '실제 휴대폰은 여기서 끌 수 없습니다. 휴대폰에서 꺼 주세요',
  ],
  ['Timed out waiting for the emulator to start', '에뮬레이터가 켜지기를 기다리다 시간이 지났습니다'],
  ['Could not send the input', '입력을 보내지 못했습니다'],
  ['Unknown input', '알 수 없는 입력입니다'],
  ['There is no device screen session', '기기 화면 세션이 없다'],
  ['Could not find the running emulator', '켜진 에뮬레이터를 찾지 못했습니다'],
  [
    'The device id format is not valid (ios:<id> or android:<id>)',
    '기기 id 형식이 맞지 않다(ios:<id> 또는 android:<id>)',
  ],
  // devices/device-routes.ts
  ['phone must be true or false.', 'phone은 참·거짓이다.'],
  // devices/log-routes.ts
  ['A log source is required.', '로그 출처가 필요하다.'],
  ['Logs of my browser tabs cannot be read on a phone.', '폰에서는 내 브라우저 탭의 로그를 읽지 않는다.'],
  // devices/logs.ts
  ['simctl ended ({0*})', 'simctl이 끝났다({0})'],
  ['signal', '신호'],
  ['iOS simulator logs can be read only on a Mac.', 'iOS 시뮬레이터 로그는 맥에서만 읽을 수 있다.'],
  ['The simulator id is not valid.', '시뮬레이터 id가 맞지 않다.'],
  // git/discard.ts
  ['The file changed after it was reviewed.', '확인한 뒤 파일이 바뀌었다.'],
  // git/file-routes.ts
  ['That file does not exist.', '그 파일이 없다.'],
  ['The file request is not in the right format.', '파일 요청 형식이 맞지 않다.'],
  ['worktree is required.', 'worktree가 필요하다.'],
  ['worktree and path are required.', 'worktree와 path가 필요하다.'],
  [
    'worktree, a path inside the worktree, and an offset of 0 or more are required.',
    'worktree, 워크트리 안의 path, 0 이상의 offset이 필요하다.',
  ],
  ['worktree and a path inside the worktree are required.', 'worktree와 워크트리 안의 path가 필요하다.'],
  ['Range accepts only a single bytes range.', 'Range는 bytes 구간 하나만 받는다.'],
  [
    'worktree is required, and the name to find can be up to 256 characters.',
    'worktree가 필요하고 찾을 이름은 256자까지다.',
  ],
  ['The search request is not in the right format.', '찾기 요청 형식이 맞지 않다.'],
  // git/git-routes.ts
  ['The encoding setting of the file to compare is not valid.', '비교할 파일의 인코딩 설정이 잘못되었습니다.'],
  ['The git action is not in the right format.', 'git 동작 형식이 맞지 않다.'],
  ['Check the workspace and the draft request.', '작업 공간과 초안 생성 요청을 확인하세요.'],
  ['Check the file path or commit ID.', '파일 경로나 커밋 ID를 확인하세요.'],
  ['Check the file path.', '파일 경로를 확인하세요.'],
  ['Check the upstream branch name.', '업스트림 브랜치 이름을 확인하세요.'],
  ['Check the file paths and commit IDs.', '파일 경로와 커밋 ID를 확인하세요.'],
  ['The paths to check are not in the right format.', '확인할 경로 형식이 맞지 않다.'],
  ['The conflict resolution is not in the right format.', '충돌 해결 형식이 맞지 않다.'],
  ['The files to discard are not in the right format.', '버릴 파일 형식이 맞지 않다.'],
  // git/notes.ts
  [
    'There are too many notes. Delete notes you have sent, then add more.',
    '메모가 너무 많다. 보낸 메모를 지운 뒤 다시 단다.',
  ],
  ['This note was already deleted.', '이미 지운 메모다.'],
  // git/review-routes.ts
  ['{0} is required.', '{0}가 필요하다.'],
  ['Unknown device.', '모르는 기기다.'],
  // git/reviews.ts
  ['Open the project on this computer and try again.', '이 컴퓨터에서 프로젝트를 열고 다시 시도하세요.'],
  ['Select a conversation for this project.', '이 프로젝트의 대화를 선택하세요.'],
  [
    'The branch changed. Refresh the project and try again.',
    '브랜치가 바뀌었습니다. 프로젝트를 새로고침하고 다시 시도하세요.',
  ],
  ['Check the repository before pushing this branch.', '브랜치를 푸시하기 전에 저장소를 확인하세요.'],
  [
    'Could not push this branch. Check your GitHub access and try again.',
    '브랜치를 푸시하지 못했습니다. GitHub 접근 권한을 확인하고 다시 시도하세요.',
  ],
  ['Check your GitHub account and try again.', 'GitHub 계정을 확인하고 다시 시도하세요.'],
  ['Could not reach GitHub. Try again.', 'GitHub에 연결하지 못했습니다. 다시 시도하세요.'],
  ['Could not read the response from GitHub. Try again.', 'GitHub의 응답을 읽지 못했습니다. 다시 시도하세요.'],
  ['There are too many results to check safely.', '결과가 너무 많아 모두 확인할 수 없습니다. 검색 범위를 좁혀 주세요.'],
  ['Check the formatter and try again.', '코드 포매터 설정을 확인하고 다시 시도하세요.'],
  [
    'The branch could not be found. Check your project before trying again.',
    '브랜치를 찾을 수 없습니다. 프로젝트를 확인하고 다시 시도하세요.',
  ],
  [
    'The repository changed. Refresh the project and try again.',
    '저장소가 바뀌었습니다. 프로젝트를 새로고침하고 다시 시도하세요.',
  ],
  ['Sign in to GitHub and try again.', 'GitHub에 로그인하고 다시 시도하세요.'],
  [
    'Could not read pull requests. Check your GitHub access and try again.',
    '풀 리퀘스트를 불러오지 못했습니다. GitHub 접근 권한을 확인하고 다시 시도하세요.',
  ],
  [
    'The branch or repository changed. Refresh the project and try again.',
    '브랜치나 저장소가 바뀌었습니다. 프로젝트를 새로고침하고 다시 시도하세요.',
  ],
  ['Invalid worktree status.', '워크트리 상태가 올바르지 않습니다.'],
  ['This worktree is not in the list.', '이 워크트리는 목록에 없다.'],
  ['Check the project settings and try again.', '프로젝트 설정을 확인한 후 다시 시도하세요.'],
  ['Choose the project folder again.', '프로젝트 폴더를 다시 선택하세요.'],
  ['Check the project folder and branch and try again.', '프로젝트 폴더와 브랜치를 확인하고 다시 시도하세요.'],
  ['Review the local setup commands again.', '이 컴퓨터에 저장한 준비 명령을 다시 검토하세요.'],
  [
    'The branch was created. Check the setup commands before running them again.',
    '브랜치를 만들었습니다. 준비 명령을 확인한 뒤 다시 실행하세요.',
  ],
  ['Create the branch on the computer that holds the project.', '프로젝트가 있는 컴퓨터에서 브랜치를 만드세요.'],
  ['Remove the folder on the computer that holds the project.', '프로젝트가 있는 컴퓨터에서 폴더를 삭제하세요.'],
  // git/worktree-routes.ts
  ['repo is required.', 'repo가 필요하다.'],
  ['A name and a base branch are required.', '이름과 기준 브랜치가 필요하다.'],
  ['Open the admin lock.', '관리 잠금을 해제하세요.'],
  ['The worktree and whether to pin it are required.', '워크트리와 고정 여부가 필요하다.'],
  ['The delete request is not in the right format.', '지우기 요청 형식이 맞지 않다.'],
  // git/worktree-service.ts
  ['The worktree changed after it was reviewed.', '확인한 뒤 워크트리가 바뀌었다.'],
  [
    'A team run or another removal is using this worktree.',
    '팀이 이 워크트리를 사용 중이거나 다른 삭제 요청을 처리하고 있습니다.',
  ],
  // hosts/daemon-connection.ts
  ['Could not connect to the Pitter daemon', 'Pitter 백그라운드 앱에 연결할 수 없다'],
  ['The Pitter daemon did not report the terminal it created', 'Pitter 백그라운드 앱이 만든 터미널을 알려 주지 않았다'],
  ['The Pitter daemon is not answering', 'Pitter 백그라운드 앱이 답하지 않는다'],
  ['The Pitter daemon sent an unknown message: {0}', 'Pitter 백그라운드 앱이 모르는 메시지를 보냈다: {0}'],
  ['unknown error', '알 수 없는 오류'],
  // hosts/daemon-links.ts
  ['That is not a Pitter daemon registration code', 'Pitter 백그라운드 앱 등록 코드가 아니다'],
  [
    'Daemons at addresses outside the tailnet are not connected',
    '테일넷 주소가 아닌 백그라운드 앱에는 연결하지 않는다',
  ],
  ['The code is wrong or has expired', '코드가 맞지 않거나 만료됐다'],
  ['There is nothing to update', '업데이트할 것이 없다'],
  ['No Pitter daemon is connected on this device', '이 기기에 연결한 Pitter 백그라운드 앱이 없다'],
  ['The Pitter daemon did not accept the screen setting: {0}', 'Pitter 백그라운드 앱이 화면 설정을 받지 않았다: {0}'],
  ['The Pitter daemon did not accept the new version: {0}', 'Pitter 백그라운드 앱이 새 버전을 받지 않았다: {0}'],
  ['The connection was removed during the update', '업데이트하는 동안 연결을 해제했다'],
  ['The new version did not start, so it went back to the previous one', '새 버전이 켜지지 않아 앞 버전으로 돌아갔다'],
  ['Could not confirm that the new version started', '새 버전이 켜졌는지 확인하지 못했다'],
  ['The daemon inside this app is older', '이 앱에 든 백그라운드 앱이 더 오래됐다'],
  // hosts/daemon-routes.ts
  ['The on/off value is required.', '켜짐 값이 필요하다.'],
  // hosts/machine-routes.ts
  ['pid and port are required.', 'pid와 port가 필요하다.'],
  ['agent is required.', 'agent가 필요하다.'],
  // hosts/project-settings-routes.ts
  ['Could not read the display rules.', '표시 규칙을 읽을 수 없습니다.'],
  ['Check the path and display rules, then load them again.', '경로와 표시 규칙을 확인하고 다시 불러오세요.'],
  ['Check the project integration request.', '프로젝트 연동 요청을 확인하세요.'],
  ['Could not read the project integration details.', '프로젝트 연동 정보를 읽을 수 없습니다.'],
  [
    'Could not check the connection details. Load them again on the device.',
    '연결 정보를 확인할 수 없습니다. 기기에서 다시 불러오세요.',
  ],
  [
    'Could not confirm the sync result. Check the remote branch.',
    '동기화 결과를 확인할 수 없습니다. 원격 브랜치를 확인하세요.',
  ],
  ['Choose a project and a base branch.', '프로젝트와 기준 브랜치를 선택하세요.'],
  ['Could not check the setup commands.', '준비 명령을 확인하지 못했습니다.'],
  ['Choose a project.', '프로젝트를 선택하세요.'],
  ['Could not read the project hooks.', '프로젝트 훅을 읽을 수 없습니다.'],
  ['Check the hook settings and the save confirmation.', '훅 설정과 저장 확인을 점검하세요.'],
  ['Could not confirm that it was saved. Load it again.', '저장 결과를 확인할 수 없습니다. 다시 불러오세요.'],
  ['Check the Git action.', 'Git 작업을 확인하세요.'],
  ['Check the project and the action.', '프로젝트와 작업을 확인하세요.'],
  ['Check the project and the agent.', '프로젝트와 에이전트를 확인하세요.'],
  ['Check the action settings and the save confirmation.', '작업 설정과 저장 확인을 점검하세요.'],
  ['Change project settings one at a time.', '프로젝트 설정을 한 번에 하나씩 변경하세요.'],
  // hosts/settings-routes.ts
  ['The settings are not in the right format.', '설정 형식이 맞지 않다.'],
  [
    'This setting can be changed only in Pitter on the server computer.',
    '이 설정은 서버 컴퓨터의 Pitter에서만 바꿀 수 있어요.',
  ],
  // app/phone-surface.ts
  ['Use this in Pitter on the server computer.', '서버 컴퓨터의 Pitter에서 사용하세요.'],
  ['Check the usage query.', '사용량 조회 조건을 확인해 주세요.'],
  ['Could not read usage from the device.', '기기에서 사용량을 읽지 못했습니다.'],
  ['The dictation settings are not valid.', '잘못된 받아쓰기 설정입니다.'],
  ['Could not process the dictation settings.', '받아쓰기 설정을 처리할 수 없습니다.'],
  ['This shell is not available on this device.', '이 기기에서 사용할 수 없는 셸입니다.'],
  ['This screen is not supported.', '지원하지 않는 화면입니다.'],
  ['Could not get the list from the device.', '기기에서 목록을 가져올 수 없습니다.'],
  ['Check the item and the change.', '항목과 변경 내용을 확인하세요.'],
  ['Check the name and content of the quick command.', '빠른 명령의 이름과 내용을 확인하세요.'],
  ['Check the cleanup rules.', '정리 규칙을 확인하세요.'],
  ['Could not read the new chat permissions from the device.', '기기에서 새 채팅 권한을 읽지 못했습니다.'],
  ['Check the new chat permissions.', '새 채팅 권한을 확인하세요.'],
  ['Load the new chat permissions again.', '새 채팅 권한을 다시 불러오세요.'],
  ['Check the agent.', '에이전트를 확인하세요.'],
  ['Could not load the launch settings from the device.', '기기에서 실행 설정을 불러오지 못했습니다.'],
  ['Check the launch settings.', '실행 설정을 확인하세요.'],
  [
    'Could not confirm the launch settings on the device. Load them again.',
    '기기에서 실행 설정을 확인하지 못했습니다. 다시 불러오세요.',
  ],
  ['Check the agent settings.', '에이전트 설정을 확인하세요.'],
  ['Change device settings one at a time.', '기기 설정을 한 번에 하나씩 변경하세요.'],
  // index.ts
  ['{0} has no default team space to use', '{0}에게 쓸 팀 기본 스페이스가 없다'],
  ['That chat is closed or does not exist.', '닫혔거나 없는 채팅이다.'],
  ['could not write the pitter command connection details: {0*}', 'pitter 명령 접속 정보를 쓰지 못했다: {0}'],
  // knowledge/ask.ts
  ['Not found in the sources.', '자료에서 찾지 못했다.'],
  ['No such question.', '없는 질문이다.'],
  ['There is no conversation to follow up on.', '이어서 물을 대화가 없다.'],
  [
    'The previous question is still being answered. Ask the follow-up after it finishes.',
    '앞의 질문에 답하는 중이다. 끝난 뒤에 이어서 묻는다.',
  ],
  [
    'Up to {0} questions can be asked at the same time. Wait for the earlier answers.',
    '한꺼번에 {0}개까지 물을 수 있다. 앞의 답을 기다린다.',
  ],
  // knowledge/files.ts
  ['It is not a regular file.', '보통 파일이 아니다.'],
  // knowledge/folder.ts
  ['Untitled', '제목 없음'],
  ['No such source.', '없는 자료다.'],
  ['The file is too large. Files up to 50 MB can be added.', '파일이 너무 크다. 50MB까지 넣을 수 있다.'],
  ['This source has not been read yet.', '아직 읽지 못한 자료다.'],
  ['There is no received file.', '받은 파일이 없다.'],
  ['sources of the topic is not a folder.', '주제의 sources가 폴더가 아니다.'],
  ['No such topic.', '없는 주제다.'],
  ['A folder with the same name already exists: {0}', '같은 이름의 폴더가 이미 있다: {0}'],
  ['The folder name and the source ID differ.', '폴더 이름과 자료 ID가 다르다.'],
  // knowledge/index-client.ts
  ['Search stopped. Try indexing again.', '검색이 멈췄다. 다시 색인해 본다.'],
  ['This app does not include the part that searches sources.', '자료를 찾는 부분이 이 앱에 들어 있지 않다.'],
  // knowledge/index-db.ts
  ['different format', '다른 형식'],
  ['corrupted index', '깨진 색인'],
  // knowledge/intake.ts
  ['This app does not include the part that reads sources.', '자료를 읽는 부분이 이 앱에 들어 있지 않다.'],
  // knowledge/knowledge-routes.ts
  ['The file is not in the folder. Index again.', '파일이 폴더에 없다. 다시 색인한다.'],
  ['Could not process the knowledge request.', '지식 요청을 처리하지 못했다.'],
  ['The position is not a number.', '자리가 숫자가 아니다.'],
  ['The address expired or the file does not exist.', '주소가 만료됐거나 파일이 없다.'],
  // knowledge/knowledge.ts
  ['That is not the full path of an existing folder.', '있는 폴더의 전체 경로가 아니다.'],
  ['Could not read this folder.', '이 폴더를 읽지 못했다.'],
  ['The address expired.', '주소가 만료됐다.'],
  [
    'This app does not include the part that reads and searches sources.',
    '자료를 읽고 찾는 부분이 이 앱에 들어 있지 않다.',
  ],
  ['Only PDF, CSV, TXT and Markdown files can be added.', 'PDF, CSV, TXT, 마크다운 파일만 넣을 수 있다.'],
  ['The uploaded file expired. Upload it again.', '올린 파일이 만료됐다. 다시 올린다.'],
  ['Could not open the knowledge folder. Check its location.', '지식 폴더를 열지 못했다. 위치를 확인한다.'],
  // knowledge/reader-process.ts
  ['Could not start the process that reads sources: {0}', '자료를 읽는 프로세스를 띄우지 못했다: {0}'],
  // knowledge/reader/html.ts
  ['Image', '그림'],
  // knowledge/web-fetch.ts
  [
    'Addresses pointing to this computer or the internal network are not fetched.',
    '이 컴퓨터나 내부망을 가리키는 주소는 받지 않는다.',
  ],
  ['The web server answered {0}.', '웹 서버가 {0}로 답했다.'],
  ['It is not text or a PDF.', '글이나 PDF가 아니다.'],
  ['The address keeps redirecting elsewhere.', '주소가 계속 다른 곳으로 넘어간다.'],
  ['Fetching the web page timed out.', '웹 글을 받는 시간이 지났다.'],
  ['Could not fetch the web page.', '웹 글을 받지 못했다.'],
  ['The address is not valid.', '주소가 올바르지 않다.'],
  ['The web page is too large.', '웹 글이 너무 크다.'],
  // remote/admin-lock-routes.ts
  ['The PIN must be 6 to 12 digits.', 'PIN은 숫자 6~12자리다.'],
  ['Check your current PIN and try again.', '현재 PIN을 확인하고 다시 시도하세요.'],
  ['Passkeys cannot be used at this address.', '이 주소에서는 패스키를 쓸 수 없다.'],
  ['This origin is not allowed.', '허용하지 않은 출처다.'],
  ['The passkey value is not valid.', '패스키 값이 맞지 않다.'],
  [
    'You will be disconnected. You can reconnect only from Pitter on the server computer.',
    '지금 쓰는 연결이 끊겨요. 서버 컴퓨터의 Pitter에서만 다시 연결할 수 있어요.',
  ],
  // remote/admin-lock.ts
  [
    'The PIN is locked. Unlock it in Pitter on the server computer.',
    'PIN이 잠겼어요. 서버 컴퓨터의 Pitter에서 풀어 주세요.',
  ],
  ['The PIN is wrong.', 'PIN이 맞지 않다.'],
  ["This device's registration was revoked.", '등록이 해제된 기기다.'],
  ['This passkey is not registered on this device.', '이 기기에 등록하지 않은 패스키다.'],
  ['The time to verify has passed. Try again.', '확인할 시간이 지났다. 다시 시도한다.'],
  [
    'Set the remote admin PIN in Pitter on the server computer first.',
    '서버 컴퓨터의 Pitter에서 원격 관리 PIN을 먼저 정해 주세요.',
  ],
  // remote/cloudflare.ts
  [
    'Could not open the tunnel token. Unlock the keychain and try again.',
    '터널 토큰을 열지 못했어요. 키체인 잠금을 풀고 다시 시도해 주세요.',
  ],
  [
    'Could not access the tunnel token. Unlock the keychain and try again.',
    '터널 토큰에 접근할 수 없어요. 키체인 잠금을 풀고 다시 시도해 주세요.',
  ],
  ['The tunnel settings changed. Try again.', '터널 설정이 바뀌었어요. 다시 시도해 주세요.'],
  [
    'Unlock the keychain before replacing the saved daemon login.',
    '연결한 컴퓨터의 로그인 정보를 바꾸려면 먼저 키체인 잠금을 풀어 주세요.',
  ],
  [
    'Could not verify the saved login. Unlock the keychain and try again.',
    '저장된 로그인 정보를 확인하지 못했어요. 키체인 잠금을 풀고 다시 시도해 주세요.',
  ],
  [
    'The host name, team name, AUD tag and tunnel token are all required to turn it on.',
    '호스트 이름, 팀 이름, AUD 태그, 터널 토큰을 모두 넣어야 켤 수 있다.',
  ],
  ['Cloudflare setting is not valid: {0}', 'Cloudflare 설정 값이 맞지 않다: {0}'],
  ['The Cloudflare settings are not valid.', 'Cloudflare 설정 값이 맞지 않다.'],
  // remote/cloudflared.ts
  ['cloudflared ended ({0*})', 'cloudflared가 끝났다({0})'],
  // remote/native-push.ts
  ['apple-team.txt has no 10-character team ID', 'apple-team.txt에 10자리 팀 ID가 없다'],
  ['firebase.json is not a service account key', 'firebase.json이 서비스 계정 키가 아니다'],
  ['could not read the {0} key', '{0}의 키를 읽지 못했다'],
  ['there is no APNs key', 'APNs 키가 없다'],
  ['there is no Firebase key', 'Firebase 키가 없다'],
  ['Google authentication HTTP {0}', 'Google 인증 HTTP {0}'],
  ['unexpected Google authentication response', 'Google 인증 답이 예상과 다르다'],
  ['APNs timed out', 'APNs 시간 초과'],
  ['APNs did not answer', 'APNs가 답하지 않았다'],
  // remote/passkey.ts
  ['Could not verify the passkey ({0*}).', '패스키를 확인하지 못했다({0}).'],
  ['registration data', '등록 정보'],
  ['public key type', '공개키 종류'],
  ['different passkey', '다른 패스키'],
  ['signature', '서명'],
  ['type', '종류'],
  ['challenge', '질문값'],
  ['origin', '출처'],
  ['opened inside another site', '다른 사이트 안에서 열림'],
  ['length', '길이'],
  ['address', '주소'],
  ['user present', '사용자 있음'],
  ['user verified', '사용자 확인'],
  ['Could not verify the passkey (public key).', '패스키를 확인하지 못했다(공개키).'],
  // remote/push.ts
  ['Could not send the test notification. Try again later.', '시험 알림을 보내지 못했어요. 잠시 후 다시 시도하세요.'],
  ['timed out', '시간 초과'],
  ['The push subscription is not in the right format.', '푸시 구독 형식이 맞지 않다.'],
  ['The app notification registration is not in the right format.', '앱 알림 등록 형식이 맞지 않다.'],
  ['Notifications are not turned on for this device.', '이 기기는 알림을 켜지 않았다.'],
  [
    "The phone's notification address no longer works. Turn notifications on again.",
    '폰의 알림 주소가 더는 통하지 않는다. 알림을 다시 켠다.',
  ],
  // remote/remote.ts
  [
    'The code is wrong or has expired. Show a new code on the desktop.',
    '코드가 맞지 않거나 만료됐다. 데스크톱에서 새 코드를 띄우세요.',
  ],
  // remote/tailscale.ts
  [
    'Could not find the tailscale CLI. Install the Tailscale app and sign in.',
    'tailscale CLI를 찾지 못했다. Tailscale 앱을 설치하고 로그인하세요.',
  ],
  ['tailscale status has no DNSName (check that you are signed in)', 'tailscale status에 DNSName이 없다(로그인 확인)'],
  // remote/web-push.ts
  ['the p256dh key is not in the right format', 'p256dh 키 형식이 맞지 않다'],
  ['the auth secret is too short', 'auth 비밀 값이 짧다'],
  ['the push body is too long', '푸시 본문이 너무 길다'],
]
