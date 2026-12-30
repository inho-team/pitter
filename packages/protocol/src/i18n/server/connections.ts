import type { Row } from '../lookup.js'

export const connections: Row[] = [
  // external-assistants
  [
    'Tailscale is not on this computer. Install it, sign in, then try again.',
    '이 컴퓨터에 Tailscale이 없습니다. 설치하고 로그인한 후 다시 시도하세요.',
  ],
  [
    'Tailscale is off or signed out on this computer. Turn it on and sign in.',
    '이 컴퓨터에서 Tailscale이 꺼져 있거나 로그아웃되어 있습니다. Tailscale을 켜고 로그인하세요.',
  ],
  [
    'Tailscale did not open the public address. Allow Funnel for this computer in your Tailscale settings.',
    'Tailscale이 공개 주소를 열지 못했습니다. Tailscale 설정에서 이 컴퓨터의 Funnel을 허용하세요.',
  ],
  [
    'Another program on this computer already uses Tailscale port 10000. Remove it from Tailscale, then try again.',
    '이 컴퓨터의 다른 프로그램이 이미 Tailscale 포트 10000을 쓰고 있습니다. Tailscale에서 그 연결을 제거한 후 다시 시도하세요.',
  ],
  [
    'Another program is using port {0}. Close it, then try again.',
    '다른 프로그램이 포트 {0}을(를) 쓰고 있습니다. 그 프로그램을 닫은 후 다시 시도하세요.',
  ],
  ['Could not reach Tailscale. Check that it is running.', 'Tailscale에 연결할 수 없습니다. 실행 중인지 확인하세요.'],
  ['Choose an assistant and a project.', '어시스턴트와 프로젝트를 선택하세요.'],
  [
    'This project is no longer on this computer. Choose another project.',
    '이 컴퓨터에 해당 프로젝트가 더는 없습니다. 다른 프로젝트를 선택하세요.',
  ],
  ['This assistant is already disconnected.', '이 어시스턴트는 이미 연결이 해제되었습니다.'],
  ['Connect to Pitter', 'Pitter에 연결'],
  [
    '{0} asks to hand tasks to the bots in your Pitter project, read their replies and answer their questions.',
    '{0}에서 내 Pitter 프로젝트의 봇에게 일을 맡기고, 답을 읽고, 질문에 답하려고 합니다.',
  ],
  [
    'Enter a code only if you started this connection yourself. You can get the code in Pitter settings.',
    '직접 시작한 연결일 때만 코드를 입력하세요. 코드는 Pitter 설정에서 받을 수 있습니다.',
  ],
  ['Code from Pitter', 'Pitter에서 받은 코드'],
  ['Allow this access', '이 접속 허용'],
  ['Do not allow', '허용하지 않음'],
  [
    'This connection link does not work. Start again from the assistant.',
    '이 연결 링크를 사용할 수 없습니다. 어시스턴트에서 다시 시작하세요.',
  ],
  ['Allow once', '한 번 허용'],
  ['Cancel', '취소'],
  [
    'Allow the agent to upload a new file here? People with access to the folder may see it.',
    '에이전트가 여기에 새 파일을 올리도록 허용할까요? 폴더에 접근할 수 있는 사람에게 파일이 보일 수 있습니다.',
  ],
  ['Allow the agent to create this Google Drive folder?', '에이전트가 Google Drive에 이 폴더를 만들도록 허용할까요?'],
  ['Allow the agent to replace this Google Drive file?', '에이전트가 Google Drive의 이 파일을 교체하도록 허용할까요?'],
  [
    'Allow the agent to move this item? People with access to the destination may see it.',
    '에이전트가 이 항목을 이동하도록 허용할까요? 대상 폴더에 접근할 수 있는 사람에게 항목이 보일 수 있습니다.',
  ],
  [
    'Allow the agent to move this item to the trash? Google Drive deletes it after 30 days.',
    '에이전트가 이 항목을 휴지통으로 옮기도록 허용할까요? Google Drive가 30일 후에 삭제합니다.',
  ],
  [
    'Check access to this Google Drive folder and try again.',
    '이 Google Drive 폴더의 접근 권한을 확인한 후 다시 시도하세요.',
  ],
  [
    'Drive commands work only on the Mac running Pitter.',
    'Pitter를 실행 중인 Mac에서만 Drive 명령을 사용할 수 있습니다.',
  ],
  [
    'Could not complete the Google Drive request. Check the file and try again.',
    'Google Drive에서 작업을 완료하지 못했습니다. 파일을 확인한 후 다시 시도하세요.',
  ],
  ['Check the Google Drive request and try again.', 'Google Drive 요청 내용을 확인한 후 다시 시도하세요.'],
  ['Unlock the keychain on this computer and try again.', '이 컴퓨터에서 키체인 잠금을 해제한 후 다시 시도하세요.'],
  ['Could not reach Google Drive. Try again later.', 'Google Drive에 연결할 수 없습니다. 잠시 후 다시 시도하세요.'],
  [
    'Sign in to Google Drive on this computer and try again.',
    '이 컴퓨터에서 Google Drive에 로그인한 후 다시 시도하세요.',
  ],
  [
    'Manage Google Drive on the computer running Pitter.',
    'Pitter를 실행 중인 컴퓨터에서 Google Drive 연결을 관리하세요.',
  ],
  ['Check the database connection and SQL statement.', '데이터베이스 연결과 SQL 문을 확인하세요.'],
  // cli/cli-access.ts
  ['Authentication is required. Restart the Pitter app.', '인증이 필요하다. Pitter 앱을 다시 켠다.'],
  [
    'Browser commands work only on the computer that has the Pitter app.',
    '브라우저 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
  ],
  [
    'Video commands work only on the computer that has the Pitter app.',
    '영상 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
  ],
  [
    'UI check commands work only on the computer that has the Pitter app.',
    'UI 검사 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
  ],
  [
    '3D scene commands work only on the computer that has the Pitter app.',
    '3D 장면 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.',
  ],
  ['Unknown status: {0}', '모르는 상태: {0}'],
  ['That is not a ticket key.', '티켓 키가 아니다.'],
  ['No such ticket: {0}.', '{0} 티켓이 없다.'],
  ['The absolute path of the current folder is required.', '현재 폴더의 절대 경로가 필요하다.'],
  ['That is not a request ID.', '요청 ID가 아니다.'],
  ['The wait time is not valid.', '대기 시간이 잘못됐다.'],
  ['The number of items to read is not valid.', '읽을 개수가 잘못됐다.'],
  ['The number of lines to read is not valid.', '읽을 줄 수가 잘못됐다.'],
  ['Unknown command route.', '모르는 명령 경로다.'],
  // cli/cli-devices.ts
  [
    'The code is wrong or has expired. Get a new code in Pitter settings.',
    '코드가 맞지 않거나 만료됐다. Pitter 설정에서 새 코드를 받는다.',
  ],
  // cli/cli-remote.ts
  [
    'This Pitter does not include the command to install on other devices.',
    '이 Pitter에는 다른 기기에 설치할 명령이 들어 있지 않다.',
  ],
  [
    'Tailscale is missing. Install the Tailscale app and sign in.',
    'Tailscale이 없다. Tailscale 앱을 설치하고 로그인한다.',
  ],
  ['Tailscale is off or signed out.', 'Tailscale이 꺼져 있거나 로그인이 풀렸다.'],
  ['Another program is using port {0}.', '다른 프로그램이 {0} 포트를 쓰고 있다.'],
  ['A code is required.', '코드가 필요하다.'],
  ['Unknown path.', '모르는 경로다.'],
  ['This computer already has it.', '이 컴퓨터에는 이미 있다.'],
  // cli/cli-terminals.ts
  [
    'Same request ID, but the worktree, title or command differs from the first time. No new terminal was created.',
    '같은 요청 ID인데 워크트리, 제목, 명령이 처음과 다르다. 새로 만들지 않았다.',
  ],
  [
    'The device where this request created a terminal is no longer in Pitter.',
    '이 요청으로 터미널을 만든 기기가 이제 Pitter에 없다.',
  ],
  ['Could not create the terminal', '터미널을 만들지 못했다'],
  ['Could not read the terminal', '터미널을 읽지 못했다'],
  ['Nothing was typed.', '입력하지 않았다.'],
  [
    '{0}: the terminal did not accept all of the input. Part of it may have gone in, so read the terminal to check.',
    '{0}: 터미널이 입력을 다 받지 않았다. 일부만 들어갔을 수 있으니 읽어서 확인한다.',
  ],
  [
    'Typing failed (part of it may have gone in, so read the terminal to check)',
    '입력하다가 실패했다(일부만 들어갔을 수 있으니 읽어서 확인한다)',
  ],
  ['It was not closed.', '닫지 않았다.'],
  ['Could not close it', '닫지 못했다'],
  ['This terminal was not created with pitter terminal create.', 'pitter terminal create로 만든 터미널이 아니어서'],
  ['Could not check whether an agent is running there. {0}', '에이전트가 도는지 확인하지 못해 {0}'],
  [
    '{0}: could not check in time whether an agent is running there. {1}',
    '{0}: 에이전트가 도는지 제때 확인하지 못해 {1}',
  ],
  ['An agent is running in this terminal.', '에이전트가 도는 터미널이어서'],
  ['It cannot be confirmed whether an agent is running there.', '에이전트가 도는지 확인할 수 없어'],
  ['terminal', '터미널'],
  ['terminal command failed: {0}: {1*}{2}', '터미널 명령 실패: {0}: {1}{2}'],
  // computer/computer-apps.ts
  ["It could press the user's approval screen", '사용자의 승인 화면을 누를 수 있다'],
  ['Passwords are visible', '비밀번호가 보인다'],
  ['It could change app permissions', '앱 권한을 바꿀 수 있다'],
  [
    'It is the same as allowing the whole shell. Use pitter terminal',
    '셸 전체를 허용하는 것과 같다. pitter terminal을 쓴다',
  ],
  ['Its apps cannot be told apart', '앱을 서로 구분할 수 없다'],
  // computer/computer-control.ts
  [
    'The user stopped this. Do not continue another way; ask the user whether you may go on.',
    '사용자가 멈췄다. 다른 방법으로 이어 하지 말고, 계속해도 되는지 사용자에게 묻는다.',
  ],
  [
    'The user refused. Do not use another way; ask the user.',
    '사용자가 거절했다. 다른 방법을 쓰지 말고 사용자에게 묻는다.',
  ],
  [
    'The element number is old or was never read. Read again with pitter computer read.',
    '요소 번호가 옛것이거나 읽은 적이 없다. pitter computer read로 다시 읽는다.',
  ],
  [
    'This action cannot be done in the background. First see whether set or action can do it; if not, add --front --reason <reason> to the same command.',
    '뒤에서 할 수 없는 동작이다. set이나 action으로 할 수 있는지 먼저 보고, 없으면 같은 명령에 --front --reason <이유>를 붙인다.',
  ],
  [
    'This app comes to the front by itself on an action like this. If it is really needed, add --front --reason <reason> to the same command.',
    '이 앱은 이런 동작을 하면 스스로 화면 앞으로 나온다. 꼭 필요하면 같은 명령에 --front --reason <이유>를 붙인다.',
  ],
  [
    'This app is not running, and its executable was not permitted. Ask the user to start it.',
    '이 앱은 꺼져 있고, 켤 실행 파일은 허용받지 않았다. 사용자에게 켜 달라고 한다.',
  ],
  [
    '{0}: orca on this device does not report whether an element is usable. Use --text.',
    '{0}: 이 기기의 orca는 쓸 수 있는 요소인지 알려 주지 않는다. --text를 쓴다.',
  ],
  ['This request has already ended.', '이미 끝난 부탁이다.'],
  ['bringing the window to the front for', '창을 앞으로 가져오는 동작'],
  ['control of', '조작'],
  ['allowed', '허용'],
  ['refused', '거절'],
  ['This refusal has already ended.', '이미 끝난 거절이다.'],
  ['notice', '알림'],
  ['{0} cannot be controlled. {1*}.', '{0}은(는) 조작할 수 없는 앱이다. {1}.'],
  [
    'App control is available only to an agent running in an open chat in Pitter or orca.',
    '앱 조작은 Pitter나 orca의 열린 채팅에서 도는 에이전트만 쓸 수 있다.',
  ],
  ['chat check', '채팅 확인'],
  ['Could not confirm which chat this is. Run it again.', '어느 채팅인지 확인하지 못했다. 다시 실행한다.'],
  ['app list', '앱 목록'],
  ['Several apps have the same name. Choose one by ID: {0}', '이름이 같은 앱이 여럿이다. ID로 지정한다: {0}'],
  [
    'Not among the running apps: {0}. For an app that is not running, ask with {1*}.',
    '실행 중인 앱에 없다: {0}. 꺼진 앱은 {1}로 부탁한다.',
  ],
  ['the full path of its executable', '실행 파일의 전체 경로'],
  ['its bundle ID', '번들 ID'],
  ['{0} is not running. Start it with pitter computer open.', '{0}이(가) 꺼져 있다. pitter computer open으로 켠다.'],
  [
    'You have no permission for this app (it ends after 30 minutes without use). Ask with pitter computer use.',
    '이 앱을 쓸 허용이 없다(30분 동안 쓰지 않으면 끝난다). pitter computer use로 부탁한다.',
  ],
  [
    'Another chat is using {0} on {1}, or asked for it first.',
    '{1}의 {0}은(는) 다른 채팅이 쓰고 있거나 먼저 부탁했다.',
  ],
  ['verified', '확인됨'],
  ['not verified', '확인 못 함'],
  ['done', '됨'],
  ['other app', '다른 앱'],
  [
    'The app that answered is not the permitted one ({0}), so the permission was ended. The content was discarded.',
    '답한 앱이 허용한 앱({0})이 아니어서 허용을 끝냈다. 내용은 버렸다.',
  ],
  ['failed', '실패'],
  [
    'It is unknown whether this was processed. Do not send it again; check with pitter computer read.',
    '처리됐는지 알 수 없다. 다시 보내지 말고 pitter computer read로 확인한다.',
  ],
  [
    ' It may have been sent, so check with pitter computer read.',
    ' 보냈을 수도 있으니 pitter computer read로 확인한다.',
  ],
  ['{0}: no such app or window.{1*}', '{0}: 앱이나 창이 없다.{1}'],
  [' Look again with pitter computer windows.', ' pitter computer windows로 다시 본다.'],
  [
    'The screen is locked. The user has to wake that device and unlock it.',
    '화면이 잠겨 있다. 사용자가 그 기기를 깨워 잠금을 풀어야 한다.',
  ],
  [
    'orca lacks a required permission. The user has to run orca computer permissions on that device.',
    'orca에 필요한 권한이 없다. 사용자가 그 기기에서 orca computer permissions를 실행해야 한다.',
  ],
  ['This app cannot be controlled.', '조작할 수 없는 앱이다.'],
  [
    'Shortcuts that quit an app or end the login session are not allowed. Use a menu or button, or ask the user.',
    '앱이나 로그인을 끝내는 단축키는 쓸 수 없다. 메뉴나 단추를 쓰거나 사용자에게 부탁한다.',
  ],
  ['app control failed: {0}: {1*}: {2*}{3} {4}', '앱 조작 실패: {0}: {1}: {2}{3} {4}'],
  ['It failed.', '실패했다.'],
  // computer/computer-links.ts
  [
    'The control connection was revoked. Turn app control off and on again in Pitter settings.',
    '조작 연결이 해제됐다. Pitter 설정에서 앱 조작 허용을 끄고 다시 켠다.',
  ],
  [
    'App control is off on this device. The user has to turn it on in Pitter settings.',
    '이 기기의 앱 조작이 꺼져 있다. 사용자가 Pitter 설정에서 켜야 한다.',
  ],
  [
    'That is not a pairing code. Paste the output of orca pair as it is.',
    '페어링 코드가 아니다. orca pair가 낸 글을 그대로 붙인다.',
  ],
  ['control connection failed: {0}: {1*}', '조작 연결 실패: {0}: {1}'],
  [
    'Could not connect with this code. It may have expired, so get a new one.',
    '이 코드로 연결하지 못했다. 만료됐을 수 있으니 새로 받는다.',
  ],
  ['This code is for another device.', '다른 기기의 코드다.'],
  ['Could not get a pairing code from orca on this computer.', '이 컴퓨터의 orca에서 페어링 코드를 받지 못했다.'],
  [
    'This code has no control permission. Add --grant-desktop-control.',
    '조작 권한이 없는 코드다. --grant-desktop-control을 붙인다.',
  ],
  ['Could not read the app list. {0*}', '앱 목록을 읽지 못했다. {0}'],
  // computer/computer-routes.ts
  ['An answer is required.', '답이 필요하다.'],
  ['The chat to stop is required.', '멈출 채팅이 필요하다.'],
  ['The pairing code is not valid.', '페어링 코드가 맞지 않다.'],
  // connections/connections-store.ts
  [
    '"{0}" goes through this connection. Change that connection first.',
    '"{0}" 연결이 이 연결을 거쳐 간다. 먼저 그 연결을 고친다.',
  ],
  [
    'The keychain is not available, so the saved secret cannot be opened.',
    '키체인을 쓸 수 없어 저장한 비밀값을 열지 못한다.',
  ],
  ['Could not open the saved secret. Enter it again and save.', '저장한 비밀값을 열지 못했다. 다시 입력해 저장한다.'],
  ['The connection could not be found.', '연결을 찾을 수 없다.'],
  [
    'The keychain is not available, so the secret is not saved. Save it in the installed app.',
    '키체인을 쓸 수 없어 비밀값을 저장하지 않는다. 설치한 앱에서 저장한다.',
  ],
  ['The path or content of a private key file is required.', '개인 키 파일의 경로나 내용이 필요하다.'],
  ['The connections this goes through lead back to itself.', '거쳐 가는 연결이 자기 자신으로 돌아온다.'],
  ['The connection to go through could not be found.', '거쳐 갈 연결을 찾을 수 없다.'],
  ['Only SSH connections can be gone through.', 'SSH 연결만 거쳐 갈 수 있다.'],
  // connections/file-errors.ts
  ['That file or folder does not exist on this computer', '이 컴퓨터에 그 파일이나 폴더가 없다'],
  ['That folder does not exist on this computer', '이 컴퓨터에 그 폴더가 없다'],
  ['This computer refused for lack of permission', '이 컴퓨터가 권한이 없다고 거절했다'],
  ['That place on this computer cannot be written to', '이 컴퓨터의 그 자리에는 쓸 수 없다'],
  ['The same name already exists', '같은 이름이 이미 있다'],
  ['A folder with the same name exists', '같은 이름의 폴더가 있다'],
  ["This computer's disk is full", '이 컴퓨터의 디스크가 가득 찼다'],
  ['The name is too long', '이름이 너무 길다'],
  ['This computer does not accept that name', '이 컴퓨터가 그 이름을 받지 않는다'],
  ['The connection cannot be used', '연결을 쓸 수 없다'],
  ['The file could not be processed', '파일을 처리하지 못했다'],
  // connections/local-files.ts
  ['An absolute path on this computer is required', '이 컴퓨터의 절대 경로가 필요하다'],
  // connections/remote-file-routes.ts
  ['The connection for files is not open', '파일용 연결이 열려 있지 않다'],
  ['An absolute path on the server is required', '서버의 절대 경로가 필요하다'],
  ['To delete a folder on a production server, type its name', '운영 서버의 폴더는 이름을 적어야 지운다'],
  // connections/remote-remove.ts
  ['The home folder and the folders above it are not deleted', '홈 폴더와 그 윗폴더는 지우지 않는다'],
  ['That file or folder does not exist on the server', '서버에 그 파일이나 폴더가 없다'],
  // connections/remote-stream.ts
  ['The file name is not valid', '파일 이름이 맞지 않다'],
  ['The file did not arrive completely', '파일을 다 받지 못했다'],
  ['That file does not exist on the server', '서버에 그 파일이 없다'],
  ['It is not a file', '파일이 아니다'],
  // connections/remote-text.ts
  ['It is not a text file', '글 파일이 아니다'],
  ['The file is too large to open in the editor', '편집기로 열기에는 파일이 크다'],
  ['It is not UTF-8 text', 'UTF-8 글이 아니다'],
  ['The text is too large to save', '저장하기에는 글이 크다'],
  // connections/ssh-links.ts
  ['The host key must be checked', '호스트 키를 확인해야 한다'],
  ['Could not find ssh-agent on this computer', '이 컴퓨터에서 ssh-agent를 찾지 못했다'],
  ['There is no private key', '개인 키가 없다'],
  ['Could not open the private key file', '개인 키 파일을 열지 못했다'],
  ['It is not a private key file', '개인 키 파일이 아니다'],
  // connections/ssh-opener.ts
  ['The prompt that was waiting has ended. Open it again.', '기다리던 물음이 끝났다. 다시 연다.'],
  ['This is not the host key you just checked. Open it again.', '방금 확인한 호스트 키가 아니다. 다시 연다.'],
  ['Could not open the connection', '연결을 열지 못했다'],
  // connections/ssh-terminals.ts
  [
    'Up to {0} SSH terminals can be open. Close ones you do not use.',
    'SSH 터미널은 {0}개까지 연다. 쓰지 않는 것을 닫는다.',
  ],
  ['This SSH terminal has ended', '끝난 SSH 터미널이다'],
  // connections/transfer-copy.ts
  ['The original changed while it was being moved', '옮기는 동안 원본이 바뀌었다'],
  ['The original file does not exist on this computer', '이 컴퓨터에 원본 파일이 없다'],
  ['The original file does not exist on the server', '서버에 원본 파일이 없다'],
  ['The same name appeared while moving', '옮기는 동안 같은 이름이 생겼다'],
  // connections/transfer-plan.ts
  ['An absolute path is required', '절대 경로가 필요하다'],
  ['The destination folder does not exist', '넣을 폴더가 없다'],
  ['The file or folder to move does not exist', '옮길 파일이나 폴더가 없다'],
  ['Up to {0} files can be moved at a time', '한 번에 파일 {0}개까지 옮긴다'],
  ['A file and a folder have the same name, so it cannot be overwritten', '파일과 폴더의 이름이 겹쳐 덮어쓸 수 없다'],
  // connections/transfer-sides.ts
  ['There is a name this computer does not accept', '이 컴퓨터가 받지 않는 이름이 있다'],
  // connections/transfers.ts
  ['The same name exists. Decide what to do first', '같은 이름이 있다. 먼저 고른다'],
  ['The transfer does not exist', '전송이 없다'],
]
