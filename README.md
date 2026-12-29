<p align="center">
  <img src="apps/desktop/build/mark.svg" width="88" alt="Pitter 마크">
</p>

<h1 align="center">Pitter</h1>

<p align="center">
  <strong>Pitter는 내 컴퓨터에서 AI와 함께 일하는 로컬 우선 작업 환경입니다.</strong>
</p>

<p align="center">
  채팅에서 봇에게 영상 구성을 부탁하거나 코드 검토를 맡기세요.<br>
  여러 컴퓨터에서 진행하는 작업을 한 창에서 보고 폰으로 답할 수 있습니다.
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#첫-대화">첫 대화</a> ·
  <a href="https://pitter.iknow.run">홈페이지</a> ·
  <a href="https://github.com/inho-team/pitter/releases/latest">최신 릴리스</a> ·
  <a href="docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md">모바일 앱 설계</a> ·
  <a href="https://github.com/inho-team/pitter/issues">이슈</a>
</p>

<p align="center">
  <a href="https://github.com/inho-team/pitter/actions/workflows/ci.yml"><img src="https://github.com/inho-team/pitter/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 상태"></a>
  <a href="https://github.com/inho-team/pitter/releases/latest"><img src="https://img.shields.io/github/v/release/inho-team/pitter?label=release" alt="최신 릴리스"></a>
</p>

<p align="center">
  <img src="https://pitter.iknow.run/shots/desk-dark.webp" alt="맥북, 맥미니, Windows PC의 에이전트가 왼쪽 목록에 모여 있고 가운데에서 에이전트가 어느 방식으로 고칠지 묻는 Pitter 데스크톱 창" width="680">
  <img src="https://pitter.iknow.run/shots/m-answer-dark.webp" alt="같은 질문이 뜬 폰의 Pitter 앱에서 고르거나 허용해 답하는 화면" width="162">
</p>

<p align="center"><sub>실제 Pitter 화면입니다. 기기, 저장소, 대화는 예시입니다.</sub></p>

---

## Pitter란

Pitter(피터)는 컴퓨터에 대화와 설정을 저장합니다. 사용하는 AI 서비스에는 요청 내용이 전달될 수 있습니다. 에이전트가 실행되는 기기에서 [Orca](https://github.com/stablyai/orca)를 켜고 Pitter에 연결하면 프로젝트의 파일과 터미널을 사용할 수 있습니다.

- 지금은 채팅에서 글을 쓰거나 코드를 검토할 수 있습니다. [영상 엔진](packages/video-engine/README.md)은 준비한 장면과 내레이션으로 MP4를 만듭니다.
- [매매 엔진](engine/ARCHITECTURE.md)에는 기본 자료형과 명령줄 도구가 있습니다. 전략 백테스트와 자동 주문은 [설계 초안](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md)에 있는 계획입니다.

## 첫 대화

1. [데스크톱 앱을 설치](#다운로드와-설치)하고 사용할 에이전트에 로그인하세요. 이 컴퓨터에서 Orca를 켠 뒤 Pitter에서 **이 컴퓨터 연결**을 선택하세요.
2. **채널 만들기**를 선택하세요. 봇이 없으면 **봇 추가**로 에이전트를 설정한 뒤 다시 **채널 만들기**를 여세요.
3. 채널 이름을 입력하고 봇을 하나 선택하세요. 담당자와 작업 위치를 확인한 뒤 **저장**을 누르세요.
4. “비 오는 날 동네 책방을 소개하는 30초 영상의 장면 세 개를 제안해 주세요.”라고 보내세요. 같은 채널에 답이 오면 “첫 장면의 내레이션을 한 문장으로 써 주세요.”라고 이어서 요청하세요.

## 메인 컴퓨터가 필요한가요?

계속 켜 둘 컴퓨터를 고르기 전에 설치한 앱의 버전을 확인하세요.

| 설치한 앱 | 서버를 실행할 수 있는 기기 | Windows 앱의 역할 |
| --- | --- | --- |
| [v0.5.0](https://github.com/inho-team/pitter/releases/tag/v0.5.0) | Apple Silicon Mac (macOS 13+) | Mac 서버에 연결합니다. |
| v0.6.0 이상 | Mac 또는 Windows x64 PC | 서버를 실행하거나 다른 컴퓨터에 연결합니다. |

기본적으로 컴퓨터마다 데이터가 분리됩니다. **컴퓨터 동기화**를 사용하려면 신뢰하는 컴퓨터끼리 Tailscale을 통해 초대를 주고받으세요. 연결된 모든 컴퓨터에 기존 티켓, 팀과 봇 설정, 채널 대화, 워크플로 정의, 프로젝트 이름, 지식 자료에서 추출한 텍스트와 답변이 전달됩니다. 다른 컴퓨터를 거쳐서도 전달되므로 초대 전에 [공유 범위와 연결 해제 방법](docs/peer-sync.md)을 확인하세요.

- **오프라인에서도** 각 컴퓨터에서 티켓을 편집할 수 있습니다. 연결이 복구되면 변경 사항을 합칩니다. 세 대 이상이라면 먼저 각 컴퓨터를 한 대 이상과 연결해 하나의 그룹을 만드세요. 모두 켜져 있을 때 각 컴퓨터에서 **5분 동안 그룹 연결 허용**을 누르세요. 연결 목록에 다른 컴퓨터가 모두 나타나면, 한 대가 잠들어도 나머지가 직접 동기화합니다.
- **폰에서는** 개발판 앱에 컴퓨터를 각각 등록하세요. 현재 서버에 접속할 수 없으면 다른 등록 기기에 연결을 시도합니다. 미발송 메시지, 초안이나 전송 중인 파일이 있으면 원래 컴퓨터를 기다립니다.
- **실행 중인 작업과 원본 파일**은 작업한 컴퓨터에 남습니다. 그 컴퓨터가 잠들면 실행 중인 터미널과 에이전트에 다시 접속하려면 컴퓨터를 깨워야 합니다. 자동 워크플로는 처음 만든 컴퓨터에서만 켤 수 있습니다.

## 홈페이지 바로가기

[pitter.iknow.run](https://pitter.iknow.run)의 각 섹션으로 바로 갑니다.

| 섹션 | 내용 |
| --- | --- |
| [폰에서 답하기](https://pitter.iknow.run/#answer) | 에이전트가 멈춰 물으면 폰에서 보고 답하는 흐름 |
| [일 맡기기](https://pitter.iknow.run/#work) | Bot과 티켓으로 할 일을 맡기는 방법 |
| [워크플로](https://pitter.iknow.run/#flow) | 티켓 상태나 정한 시각으로 시작하는 되풀이 순서 |
| [연결 방식](https://pitter.iknow.run/#connect) | 서버 컴퓨터, 다른 컴퓨터, 폰·태블릿의 연결 |
| [스킨](https://pitter.iknow.run/#skins) | 스킨 6종과 밝은·어두운 테마 |
| [명령](https://pitter.iknow.run/#agents) | 에이전트가 쓰는 `pitter` 명령 |
| [받기](https://pitter.iknow.run/#get) | 다운로드와 설치 전 준비물 |

## 핵심 기능

### 에이전트가 멈추면 폰에서 이어 줍니다

에이전트는 방법을 고르거나 명령을 허용받아야 할 때 멈춥니다. Pitter는 답이 필요한 대화를 첫 화면 맨 위에 모아 보여 주고, 어느 컴퓨터의 어느 브랜치에서 묻는지 함께 보여 줍니다. 여러 건이면 한 건씩 차례로 답하면 컴퓨터에서 일이 이어집니다.

- 첫 화면에서 답이 필요한 대화 수와 에이전트별 상태(진행 중·끝남·답을 기다림)를 봅니다.
- 질문에 고르거나 허용해 답하고, 대화를 이어 가며 사진과 파일을 붙입니다.
- 폰에서도 터미널을 열고, 파일을 고쳐 커밋하고, 컴퓨터 화면을 조작합니다. 에이전트가 브라우저에서 막히면 이어받아 직접 처리하고 돌려줍니다.
- 앱은 Face ID나 지문으로 잠글 수 있습니다.

### 할 일은 티켓으로, 순서는 워크플로로

- **Bot과 티켓** — 에이전트마다 이름·역할·지시문을 정해 Bot으로 만듭니다. 티켓에서 맡을 Bot을 고르면 채팅이 시작되고, 답이 필요한 티켓에는 `확인 필요`가 붙습니다. 티켓 번호는 `PIT-12` 형식입니다.
- **워크플로** — 티켓 상태가 바뀌거나 정한 시각이 되면 시작합니다. 여러 Bot에게 나눠 맡기고, 결과가 모이면 사람에게 묻습니다. 반려하면 앞 단계로 돌아가고, 승인하면 다음 단계로 넘어갑니다.
- **작업 현장** — 지금 일하는 에이전트를 카드로 모아 보고, 답을 기다리는 카드를 눌러 바로 답할 곳으로 갑니다.

### 여러 컴퓨터를 한 화면으로

- **서버로 쓸 컴퓨터를 선택합니다.** 각 컴퓨터에서 실행 중인 Orca와 페어링해 저장소와 워크트리를 한 목록에 모읍니다.
- **병렬 워크트리** — 워크트리를 화면에서 바로 만들고, 워크트리마다 터미널·에이전트·변경·파일을 오갑니다. 지우기 전에 커밋하지 않은 파일, 푸시하지 않은 커밋, 함께 닫힐 세션을 보여 주고, 잃을 것이 있으면 이름을 입력해야 지웁니다. 병합된 워크트리의 정리 후보는 카드로 알려 주고 고른 것만 지웁니다.
- **영속 터미널** — Windows 터미널은 Pitter 데몬이 쥐어, Pitter를 끄거나 데몬을 업데이트해도 안의 프로그램이 계속 돕니다. 다시 붙으면 화면과 스크롤백이 이어지고, 데스크톱과 폰이 같은 터미널을 함께 봅니다. 데몬 터미널에서 도는 에이전트도 상태(작업 중·확인 필요·끝남)를 표시합니다.
- **폰과 태블릿**은 서버 컴퓨터의 Pitter에 표시되는 QR 코드로 등록합니다. 같은 컴퓨터에서 등록을 해제할 수 있습니다.
- **검토와 PR** — 바뀐 코드를 보고 줄에 메모를 달아 다시 고치게 하거나, 직접 편집하고, 커밋·충돌 해결·PR 만들기까지 Pitter 안에서 합니다.
- **연결** — Orca가 없는 서버는 SSH 터미널로 붙고, SFTP로 파일을 옮기고 고칩니다.

### 에이전트끼리도 일을 맡깁니다 (`pitter` 명령)

`pitter` 명령과 에이전트용 스킬은 연결한 컴퓨터에 설치해 씁니다. 예를 들어 Claude Code가 Codex에게 새 워크트리에서 할 일을 맡기고, 끝나면 같은 채팅으로 결과를 받습니다.

```sh
pitter task start --agent codex \
  --title "주문 API 테스트 고치기" \
  --body-file task.md --new fix-order-test
```

| 명령 | 하는 일 |
| --- | --- |
| `pitter task` | 다른 에이전트에게 일을 맡기고, 결과를 받고, 멈추거나 다시 맡깁니다. |
| `pitter session` | 에이전트 채팅을 시작하고, 메시지를 보내고, 대화를 읽습니다. |
| `pitter terminal` | 개발 서버처럼 오래 도는 명령을 터미널에 띄우고 읽습니다. |
| `pitter browser` | Pitter 브라우저의 분리된 공간에서 페이지를 열고 조작합니다. |
| `pitter computer` | 허락받은 앱의 화면을 읽고 누르고 입력합니다. |
| `pitter ticket` | 티켓을 만들고 상태와 링크를 고칩니다. |

### 그 밖에

- **브라우저와 컴퓨터** — Pitter 브라우저의 분리된 공간에서 페이지를 열고 조작하며, 데몬의 화면 모듈로 허락받은 앱의 화면을 읽고 누르고 입력합니다.
- **3D 장면** — 에이전트가 만든 Three.js 장면을 탭에서 돌아다니며 보고, 이어지는 말로 고칩니다. 장면 코드는 격리된 틀(`sandbox="allow-scripts"`)에서 돕니다.
- **영상** — [`packages/video-engine`](packages/video-engine/README.md)(Rust, `vengine`)이 장면 JSON과 문장별 내레이션 WAV로 MP4와 자막(SRT)을 렌더링합니다. GLB 3D 모델 장면과 지도 장면을 지원합니다.
- **지식** — 자료를 넣고 물으면 근거가 된 원문과 함께 답합니다.
- **Google 캘린더** — 서버 컴퓨터에서 Google 계정을 연결하면 기본 캘린더 일정을 Pitter에서 보고 수정합니다. → [docs/google-calendar.md](docs/google-calendar.md)
- **스킨**은 주황, 남색, 보라색, 흰색, 검정색, 파랑색 중에서 고릅니다. 스킨마다 밝은 테마와 어두운 테마가 있고, 컴퓨터와 폰에서 따로 고릅니다.

## 다운로드와 설치

[최신 안정 버전](https://github.com/inho-team/pitter/releases/latest)의 **Assets**에서 컴퓨터에 맞는 설치 파일을 고르세요. 목록에 해당 파일이 없으면 그 버전에서는 해당 기기용 설치 파일을 제공하지 않습니다.

| Platform | Requirements | File to look for | Installation notes |
| --- | --- | --- | --- |
| **macOS** | Apple Silicon, macOS 13+ | `pitter-mac-arm64.dmg` | Open the disk image and drag Pitter to Applications. |
| **macOS** | Intel x64 | `pitter-mac-x64.dmg` | Open the disk image and drag Pitter to Applications. Available since v0.6.0. |
| **Windows** | x64 | `pitter-win-x64.exe` | Windows may warn you about an unsigned installer. See the [Microsoft Store distribution plan](docs/windows-store/README.md). |
| **Android** | 64비트 ARM(arm64) | — | 준비 중 — Google Play를 거치지 않는 APK |
| **iPhone · iPad** | iOS·iPadOS 16.4 이상 | — | 준비 중 — TestFlight 초대 링크 |

- 설치 전에 다운로드한 파일의 SHA-256 값이 같은 릴리스의 `SHA256SUMS`에 있는 값과 일치하는지 확인하세요.
- Windows에서는 EXE 파일을 실행하세요. 기존 원격 연결을 유지하거나 [이 컴퓨터에서 서버를 실행](#설치하기-전에-준비할-것)할 수 있습니다.
- 업데이트한 뒤 Pitter가 열리지 않으면 [이전 버전으로 복구하는 방법](docs/desktop-release.md#recover-a-previous-version)을 확인하세요.

### 설치하기 전에 준비할 것

- macOS나 Windows x64에 새로 설치하면 앱을 처음 열 때 로컬 서버가 시작됩니다.
- v0.5.0에서 업데이트해도 기존 Windows 앱에 서버 주소가 저장돼 있으면 원격 연결을 유지합니다. 작업 표시줄의 Pitter 아이콘을 우클릭한 뒤 **이 컴퓨터에서 서버 실행**을 선택하고 앱을 완전히 종료한 다음 다시 엽니다. Mac에서는 Pitter 메뉴를 사용합니다.
- **다른 컴퓨터에 연결**을 선택하면 다음 실행부터 원격 모드로 열립니다. 서버별 데이터는 따로 보관되며 자동으로 복사되지 않습니다. 환경 변수 `PITTER_REMOTE=1`은 원격 모드를, `PITTER_REMOTE=0`은 로컬 모드를 우선합니다.
- **컴퓨터마다 [Orca](https://github.com/stablyai/orca) 앱** — 에이전트가 일할 컴퓨터에 Orca를 설치하고 켜 둡니다.
- 원격 접속에 [Tailscale](https://tailscale.com)을 쓰려면 서버와 접속할 기기에 모두 설치하고 로그인합니다. Windows에서는 Orca CLI와 Tailscale을 기본 경로에 설치하거나 실행 파일이 있는 폴더를 `PATH`에 추가합니다.
- **폰 알림 키(선택)** — 알림은 서버 컴퓨터의 Pitter가 Apple(APNs)·Google(FCM)에 직접 보냅니다. 쓰는 폰의 키를 서버 컴퓨터에 직접 넣어야 합니다 → [docs/phone-notifications.md](docs/phone-notifications.md)
- 영상 렌더링에 필요한 FFmpeg는 Mac에서 `brew install ffmpeg`로 설치합니다. Windows 설치 파일에는 FFmpeg가 포함됩니다.

### Windows에서 로컬 기능을 사용하려면

Windows x64 설치본을 직접 빌드하려면 [저장소와 의존성을 준비](#설치와-검사)한 뒤 Rust와 Visual Studio C++ 빌드 도구가 있는 환경에서 `pnpm --filter @pitter/desktop dist:win`으로 빌드합니다. 결과물은 `apps/desktop/dist/pitter-win-x64.exe`입니다. 설치 폴더의 `resources\cli\pitter.cmd`를 실행하면 앱에 포함된 Node.js를 사용합니다.

- 로컬 앱을 조작하는 에이전트는 `Ctrl+Alt+Shift+F10`으로 긴급 정지합니다. 단축키를 등록할 수 없으면 조작을 시작하지 않습니다.
- Mac에서는 화면 공유를 켜고 화면 기록을 허용하면 등록한 폰 등에서 연결할 때마다 별도 확인 없이 화면을 볼 수 있습니다. 손쉬운 사용까지 허용하면 마우스와 키보드도 조작할 수 있습니다. 원격 접근을 막으려면 설정에서 화면 보기를 끄세요.
- Windows PC의 데몬을 새 버전으로 업데이트하고 설정에서 화면 공유를 켭니다. 연결 요청이 오면 해당 PC에서 **View only**를 선택해 기본 화면만 보여 주거나 **Allow control**을 선택해 마우스와 키보드 조작까지 허용합니다. 공유 창에서 중지할 수 있습니다.
- Windows 11에서 저장된 비밀번호를 확인하려면 Windows Hello를 설정합니다. Chromium 브라우저가 보호하는 쿠키와 비밀번호는 직접 가져오지 않습니다.
- 영상 엔진과 FFmpeg, FFprobe는 설치본에 들어 있습니다. 내레이션 작업에 필요한 `whisper-cli`와 `uv`, 3D 생성에 필요한 `sculta`는 별도로 설치하고 PATH에 추가합니다.
- Android 기기는 Windows에서 연결할 수 있습니다. iOS 시뮬레이터는 Xcode가 설치된 Mac을 연결하고 기기 목록에서 선택합니다.

## 저장소 구조

pnpm 워크스페이스 모노레포입니다.

| 경로 | 역할 |
| --- | --- |
| [`apps/desktop`](apps/desktop) | Electron 데스크톱 앱은 로컬 서버를 실행하거나 원격 서버에 연결하고 창과 트레이, 업데이트를 관리합니다. |
| [`apps/web`](apps/web) | React + Vite 웹 UI. 데스크톱 창과 폰 브라우저(PWA)에서 같은 화면을 씁니다. |
| [`apps/mobile`](apps/mobile) | Expo(React Native) 폰 앱(iOS·Android). |
| [`packages/server`](packages/server) | Pitter 서버. HTTP·WebSocket API, SQLite 저장소, 에이전트·티켓·워크플로·지식·영상·화면·브라우저·컴퓨터 기능. |
| [`packages/protocol`](packages/protocol) | 서버와 화면이 함께 쓰는 API 타입(zod). |
| [`packages/orca-client`](packages/orca-client) | 켜 둔 Orca 앱에 페어링하는 클라이언트. 고정 커밋의 Orca 코드를 번들합니다(MIT, [NOTICE.md](packages/orca-client/NOTICE.md)). |
| [`packages/cli`](packages/cli) | `pitter` 명령과 에이전트용 스킬. |
| [`packages/daemon`](packages/daemon) | Windows 터미널을 관리하고 Windows와 macOS에서 화면 공유를 지원하며 에이전트 상태 신호(OSC 7501)를 해석합니다. |
| [`packages/screen-mac`](packages/screen-mac) | macOS 화면 캡처·입력 앱(Swift). 데몬이 띄웁니다. |
| [`packages/browser`](packages/browser) | Pitter 브라우저 페이지 제어(CDP). |
| [`packages/connections`](packages/connections) | SSH·SFTP 연결. |
| [`packages/video-engine`](packages/video-engine) | 영상 엔진 `vengine`(Rust). 장면 JSON과 문장별 내레이션 WAV로 MP4·SRT·WAV를 만듭니다. |
| [`packages/scene`](packages/scene) | 3D 장면 키트(Three.js). |
| [`packages/design`](packages/design) | UI 검사 규칙(잘림·넘침·한글 줄바꿈·대비). |
| [`engine/`](engine) | 매매 엔진 `pitter-trade`(Rust 워크스페이스). 구조는 [engine/ARCHITECTURE.md](engine/ARCHITECTURE.md)에 있습니다. |
| [`docs/`](docs) | 설계([specs](docs/superpowers/specs))·계획([plans](docs/superpowers/plans))·분석([analysis](docs/analysis)) 문서. |
| [`spikes/`](spikes) | 버리는 시험 기록(검사 대상 아님). |

## 빠른 시작

### 준비물

- **Node.js 24 이상** (CI는 26)과 **pnpm 10.32.1** (`packageManager`)
- Windows와 macOS에서 데스크톱을 빌드합니다. 전체 검사에는 macOS가 필요합니다.
- **Rust 1.88.0** — `engine/`과 `packages/video-engine` 빌드·시험 (`rust-toolchain.toml`)
- **FFmpeg** — 영상 엔진 시험 (`brew install ffmpeg`)

### 설치와 검사

```sh
git clone https://github.com/inho-team/pitter.git
cd pitter
pnpm install

# The first build verifies and caches the pinned MIT archive. For an offline build,
# set PITTER_ORCA_ARCHIVE to the local tar.gz file described in packages/orca-client/NOTICE.md.
pnpm build
# Set PITTER_ORCA=off before launching the server to disable Orca pairing and connections.
# Existing daemon terminals and SSH remain available. See docs/architecture/orca-dependency-inventory.md.

pnpm check   # 타입 검사 · lint · prettier · 시험 · 매매 엔진 검사(check:engine)
```

### 자주 쓰는 명령

| 명령 | 하는 일 |
| --- | --- |
| `pnpm --filter @pitter/web dev` | 웹 UI 개발 서버(Vite) |
| `pnpm --filter @pitter/desktop build` | Electron 데스크톱 앱 빌드 |
| `pnpm --filter @pitter/desktop dist` | macOS 앱 빌드(`dist/mac-arm64/Pitter.app`). 배포용 서명·공증은 `dist:mac TEAM_ID NOTARY_PROFILE` |
| `pnpm --filter @pitter/desktop dist:win` | Windows 설치본 빌드 |
| `pnpm --filter @pitter/mobile start` | Expo 개발 서버(폰 앱) |
| `node packages/video-engine/scripts/build.mjs` | 영상 엔진 `vengine` 빌드 → `packages/video-engine/out/bin/vengine` |
| `cd packages/video-engine && CARGO_TARGET_DIR=out/target cargo test --release --locked` | 영상 엔진 시험 |
| `pnpm check:engine` | 매매 엔진(`engine/`) 형식·lint·시험·층 규칙 |
| `swift test --package-path packages/screen-mac` | macOS 화면 앱 시험 |

`pnpm test`는 스테이징한 변경, 아직 스테이징하지 않은 변경과 새 파일을 기준으로 영향을 받는 패키지를 검사합니다. 공통 설정이 바뀌거나 영향 범위를 판단할 수 없으면 전체 패키지를 검사합니다. `pnpm test --dry-run`으로 실행할 명령을 미리 확인할 수 있습니다. 개별 패키지는 `pnpm --filter <패키지> test`로, 전체 패키지는 `pnpm test:all`로 검사합니다.

커밋 전에는 `pnpm check:static`을 실행하세요. [커밋 전 훅](.githooks/README.md)은 스테이징된 경로를 기준으로 검사 대상을 정하고 작업 폴더의 파일로 테스트합니다. 훅을 설치하지 않았다면 스테이징 후 `pnpm test:affected --staged`를 실행하세요.

`pnpm check`의 데스크톱 시험은 폰 화면용 Chromium을 쓰므로 먼저 `pnpm --filter @pitter/desktop exec playwright install chromium-headless-shell`이 필요합니다. 개발 규칙은 [CLAUDE.md](CLAUDE.md), 네이티브 앱의 디자인과 웹·데스크톱의 글꼴 기준은 [DESIGN.md](DESIGN.md)에 있습니다.

## 프라이버시와 로컬 우선

각 컴퓨터가 자신의 Pitter 서버를 실행할 수 있습니다. 원격 앱과 폰은 한 번에 한 서버에 연결합니다.

- Pitter는 기본적으로 `127.0.0.1:47800`에서만 요청을 받습니다. 데이터베이스와 설정은 Windows에서는 `%APPDATA%\Pitter`에, macOS에서는 `~/Library/Application Support/Pitter`에 저장합니다.
- **진단 정보는 자동으로 보내지 않습니다.** 진단 파일은 사용자가 직접 만들어 저장합니다. 버그 제보에서 민감정보를 가린 미리보기를 확인하고 동의한 뒤 GitHub에서 열면 미리보기 그대로 전달됩니다. 긴 본문은 직접 복사해 붙여 넣습니다. GitHub에서 등록하면 내용과 첨부 파일이 공개됩니다. [GitHub 계정 연결](docs/github-account.md)을 설정한 서버에서는 앱에서 바로 공개 이슈를 등록할 수도 있습니다. 이때 민감한 정보를 가린 제목과 본문, GitHub 사용자 이름이 공개됩니다. 연결한 Orca의 사용 통계 공유 여부는 각 기기의 Orca에서 관리합니다.
- **접속은 내 사설망으로.** 폰과 원격 모드의 데스크톱 앱은 Tailscale 주소로 서버에 접속합니다(원하면 Cloudflare Tunnel). 등록은 서버에 뜬 일회용 코드로 한 번만 하고, 기기 토큰은 SHA-256 해시만 저장하며, 등록은 서버에서 언제든 해제합니다. PIN·패스키(Face ID·지문) 잠금은 기기와 접속 관리, 로그인된 브라우저 열기 등 일부 작업에만 적용됩니다. 등록된 폰은 잠금을 풀지 않고도 터미널에서 명령을 실행하고 파일을 쓰거나 삭제할 수 있습니다. 폰을 잃어버리면 서버 컴퓨터에서 즉시 해당 기기의 등록을 해제하세요.
- **푸시는 Apple·Google로 직접.** 알림은 서버 컴퓨터의 Pitter가 사용자가 넣은 키로 APNs·FCM에 직접 보냅니다. 기본 설정에서는 프로젝트와 브랜치, 질문이나 결과의 한 줄 요약이 포함될 수 있습니다. 민감한 작업을 할 때는 [알림 미리보기 범위](docs/phone-notifications.md#what-apple-and-google-can-see)를 최소로 설정하세요.
- **Google 캘린더도 내 OAuth 클라이언트로.** 사용자가 만든 데스크톱 OAuth 클라이언트로 연결하고, 연결 정보는 Electron의 `safeStorage`로 암호화합니다 → [docs/google-calendar.md](docs/google-calendar.md)
- **장면 코드는 격리.** 에이전트가 만든 3D 장면은 Pitter의 화면·로그인·파일·네트워크에 닿지 못하는 틀에서 돕니다.

## 기여와 이슈

- [버그 제보 양식](https://github.com/inho-team/pitter/issues/new?template=bug_report.yml)에 버전, 운영체제, 화면, 재현 순서와 예상한 결과, 실제 결과를 적어 주세요. 본문과 첨부 파일에서 개인정보와 인증 정보를 지워 주세요.
- [기능 제안](https://github.com/inho-team/pitter/issues/new)에는 하려는 일과 필요한 동작을 적어 주세요. 외부 기여자는 먼저 이슈로 변경을 제안하세요. 관리자가 해당 이슈에서 동의한 뒤에만 PR을 열어 주세요. [권리 유보 안내](RIGHTS.md)와 [기여 안내](docs/contributing.md)를 참고하세요.
- [구현 계획](docs/superpowers/plans/)의 체크박스는 작성 당시의 기록입니다. [보안](docs/security-review/NOTICE.md), [릴리스](docs/release-compliance/NOTICE.md), [아키텍처](docs/architecture/NOTICE.md) 자료는 검토할 때 쓰는 참고 목록입니다. 감사 결과나 법률 의견을 제공하지 않습니다.

## 라이선스

별도 조건이 적용되는 경우를 제외하고 Pitter 자체 코드, 문서, 자산에 대한 모든 권리를 유보합니다. 소스 공개로 추가 사용 권한을 부여하지 않습니다. 자세한 내용은 [권리 유보 안내](RIGHTS.md)를 참고하세요. [매매 엔진](engine/Cargo.toml)은 `UNLICENSED` 표기를 유지하며, 제3자 코드와 자산에는 기존 라이선스와 고지가 적용됩니다.

- [packages/orca-client/NOTICE.md](packages/orca-client/NOTICE.md) — Orca(MIT) 클라이언트 코드
- [packages/core-runtime/NOTICE.md](packages/core-runtime/NOTICE.md)에는 Orca에서 가져온 공통 코드의 출처가 있습니다.
- [packages/daemon/NOTICE.md](packages/daemon/NOTICE.md) — Orca 터미널 호스트, ConPTY, t3code 참고
- [packages/video-engine/NOTICE.md](packages/video-engine/NOTICE.md) — 비공개 저장소 `inho-team/videos`에서 가져온 영상 엔진
- [packages/cli/NOTICE.md](packages/cli/NOTICE.md) — pstack, oh-my-teams(MIT) 참고
- [packages/design/NOTICE.md](packages/design/NOTICE.md) — oh-my-design(MIT) 참고
- [apps/web/NOTICE.md](apps/web/NOTICE.md) — 엔진 로고(lobe-icons, MIT)
- [spikes/b0-orca/NOTICE.md](spikes/b0-orca/NOTICE.md)와 [spikes/d0-daemon/NOTICE.md](spikes/d0-daemon/NOTICE.md)에서는 실험에 사용한 Orca 코드의 출처와 조건을 확인할 수 있습니다.

---

## English

[한국어 안내](#pitter란) · [Website](https://pitter.iknow.run) · [Mobile design](docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md)

Pitter is a local-first environment for working with AI. Chat with a bot to plan a video or review code. Each computer keeps its own data. Your chosen AI service can receive your requests. You can answer from a paired phone or [sync selected records](docs/peer-sync.md) between trusted computers.

The [video engine](packages/video-engine/README.md) renders prepared scenes and narration to MP4. The [trading engine](engine/ARCHITECTURE.md) includes core types and a CLI. Backtesting and automated orders are [planned workflows](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md).

### Start your first chat

1. Choose a desktop installer under **Assets** in the [latest stable release](https://github.com/inho-team/pitter/releases/latest). Check the [installer table](#다운로드와-설치) and verify your download against the same release's `SHA256SUMS`.
2. Install Pitter. A fresh desktop installation starts a local server. An upgrade keeps an existing remote connection. Sign in to your agent and open [Orca](https://github.com/stablyai/orca) on this computer. In Pitter, select **Connect this computer**.
3. Select **Create channel**. If you have no bots, choose **Add bot**, configure an agent, and reopen **Create channel**.
4. Name the channel, choose a bot, check the lead and work location, and select **Save**.
5. Send "Suggest three scenes for a 30-second video about a neighborhood bookshop on a rainy day." When the bot replies in the channel, ask "Write one sentence of narration for the first scene."

### Reports and proposals

Use the [bug form](https://github.com/inho-team/pitter/issues/new?template=bug_report.yml) or [propose a feature](https://github.com/inho-team/pitter/issues/new). Remove private data from reports and attachments. External contributors must propose changes in an issue first. Open a pull request only after a maintainer agrees in that issue. See the [contribution guide](docs/contributing.md).

[Plans](docs/superpowers/plans/) record past work. The [review guides](docs/knowledge-lookup.md#review-guides) are checklists. They provide no audit results or legal opinions.

### Daily search trends for video research

Open **Settings → Daily search trends** or ask a bot in a channel or direct message. All countries start off. Run `pitter trends list`, enable a country with `pitter trends on KR`, then use `pitter trends summary` or `pitter trends show --geo KR --purpose video --json` after the next minute check. Stop with `pitter trends off KR`. See the [source limitations and privacy notes](docs/superpowers/specs/2026-12-29-daily-search-trends.md) and `pitter skills get pitter-trends`.

### License

All rights reserved for original Pitter code, documentation, and assets unless separate terms apply. Publication grants no additional license. See the [rights notice](RIGHTS.md). The [trading engine](engine/Cargo.toml) remains marked `UNLICENSED`. Third-party materials retain their existing licenses and notices, listed in the [notice index](#라이선스).
