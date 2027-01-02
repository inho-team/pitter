<p align="center">
  <img src="apps/desktop/build/mark.svg" width="88" alt="Pitter 마크">
</p>

<h1 align="center">Pitter</h1>

<p align="center">
  <strong>Pitter는 내 컴퓨터에서 AI 봇과 대화하며 일하는 앱입니다.</strong>
</p>

<p align="center">
  봇에게 영상 구성을 부탁하거나 프로젝트의 코드 검토를 맡기세요.<br>
  여러 컴퓨터에서 진행하는 작업을 한 창에서 보고 휴대폰으로 답할 수 있습니다.
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#다운로드와-설치">설치</a> · <a href="#첫-대화">첫 대화</a> · <a href="docs/README.md">문서</a> ·
  <a href="https://inho-team.github.io/pitter/?demo=1&amp;lang=ko">설치 없이 30초 체험하기</a> ·
  <a href="https://pitter.iknow.run">홈페이지</a> ·
  <a href="https://github.com/inho-team/pitter-releases/releases/latest">최신 릴리스</a> ·
  <a href="docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md">모바일 앱 설계</a> ·
  <a href="https://github.com/inho-team/pitter-releases/issues">이슈</a>
</p>

<p align="center">
  <a href="https://github.com/inho-team/pitter/actions/workflows/ci.yml"><img src="https://github.com/inho-team/pitter/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 상태"></a>
  <a href="https://github.com/inho-team/pitter-releases/releases/latest"><img src="https://img.shields.io/github/v/release/inho-team/pitter-releases?label=release" alt="최신 릴리스"></a>
</p>

<p align="center">
  <img src="https://pitter.iknow.run/shots/desk-dark.webp" alt="맥북, 맥미니, Windows PC의 에이전트가 왼쪽 목록에 모여 있고 가운데에서 에이전트가 어느 방식으로 고칠지 묻는 Pitter 데스크톱 창" width="680">
  <img src="https://pitter.iknow.run/shots/m-answer-dark.webp" alt="휴대폰에서 같은 질문에 답하는 화면" width="162">
</p>

<p align="center"><sub>실제 Pitter 화면입니다. 기기, 저장소, 대화는 예시입니다.</sub></p>

---

## Pitter란

Pitter(피터)는 서버가 실행되는 컴퓨터에 대화와 설정을 저장합니다. 선택한 AI 서비스에는 요청 내용이 전달될 수 있습니다. 봇은 이름과 역할을 지정한 AI 에이전트입니다. 채널에서 봇과 대화하고, 나중에 확인할 일은 티켓으로 맡길 수 있습니다.

## 다운로드와 설치

1. [최신 안정 버전](https://github.com/inho-team/pitter-releases/releases/latest)의 **Assets**에서 아래 표에 맞는 파일과 `SHA256SUMS`를 받으세요. 목록에 없는 설치 파일은 해당 버전에서 제공하지 않습니다.
2. 설치 파일의 SHA-256 값이 `SHA256SUMS`의 값과 일치하는지 확인하세요. 값이 다르면 설치하지 마세요.
3. Mac에서는 DMG를 열고 Pitter를 응용 프로그램 폴더로 옮기세요. Windows에서는 EXE를 실행하세요. 서명되지 않은 설치 파일에는 Windows가 경고를 표시할 수 있습니다.

| 운영체제 / Platform | 프로세서 / Processor | 설치 파일 / Installer |
| --- | --- | --- |
| macOS 13+ | Apple Silicon | `pitter-mac-arm64.dmg` |
| macOS | Intel x64 | `pitter-mac-x64.dmg` |
| Windows | x64 | `pitter-win-x64.exe` |

이 표는 데스크톱 설치 파일을 안내합니다. 모바일 앱의 [설계 문서](docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md)와 [스토어 심사 준비 자료](docs/mobile-store/README.md)는 개발자를 위한 문서입니다.

## 첫 대화

1. 작업할 컴퓨터에서 사용할 에이전트에 로그인하세요.
2. Pitter를 열고 작업할 프로젝트 폴더를 선택하세요.
3. **채널 만들기**를 선택하세요. 봇이 없으면 **봇 추가**에서 에이전트를 설정한 뒤 **채널 만들기**를 다시 여세요.
4. 채널 이름을 입력하고 봇을 선택하세요. **담당자** 항목과 **작업 위치와 기기** 항목을 확인한 뒤 **저장**을 누르세요.
5. “비 오는 날 동네 책방을 소개하는 30초 영상의 장면 세 개를 제안해 주세요.”라고 보내세요. 답이 오면 같은 채널에서 “첫 장면의 내레이션을 한 문장으로 써 주세요.”라고 요청하세요.

## 메인 컴퓨터가 필요한가요?

v0.6.0부터 Mac과 Windows x64 PC는 각각 서버를 실행할 수 있습니다. 새로 설치하면 로컬 서버가 시작됩니다. v0.5.0의 Windows 앱은 Mac 서버에 연결하며, 업데이트 후에도 저장된 원격 연결을 유지합니다. [서버 전환과 이전 버전 복구 방법](docs/desktop.md)을 확인하세요.

- **원격 접속**을 사용하면 다른 컴퓨터나 휴대폰에서 한 서버에 연결합니다. 실행 중인 작업에 다시 접속하려면 해당 컴퓨터가 켜져 있어야 합니다.
- **컴퓨터 동기화**를 켜면 별도 서버끼리 기존 대화, 티켓, 봇 설정, 워크플로, 프로젝트 이름과 지식 자료에서 추출한 텍스트 등을 공유합니다. 다른 컴퓨터를 거쳐 그룹 전체에 전달될 수 있습니다. 원본 파일과 실행 중인 작업은 이동하지 않습니다. 초대하기 전에 [공유 범위와 연결 해제 방법](docs/peer-sync.md)을 확인하세요.

## 휴대폰 연결과 개인정보

[보안 안내](SECURITY.md)에서 저장하는 파일, 외부로 보내는 정보, 기능을 끄는 방법과 취약점 비공개 제보 절차를 확인하세요.

독립 실행 버전으로 처음 업데이트한 뒤에는 휴대폰과 컴퓨터를 다시 연결하고 원격 접근 권한을 확인하세요.

서버에 표시되는 일회용 QR 코드로 신뢰하는 휴대폰만 등록하세요. 등록한 휴대폰에서는 PIN이나 패스키를 다시 입력하지 않고도 터미널 명령을 실행하거나 파일을 삭제할 수 있습니다. 휴대폰을 잃어버리면 서버에서 즉시 등록을 해제하세요.

- 알림에는 프로젝트 이름과 질문 요약이 포함될 수 있습니다. [Apple과 Google에 전달할 내용](docs/phone-notifications.md#what-apple-and-google-can-see)을 설정하세요.
- Pitter는 진단 정보를 자동으로 보내지 않습니다. [버그 제보 미리보기](docs/bug-report-redaction.md)와 첨부 파일을 확인하고 개인정보를 지운 뒤 GitHub에 게시하세요. GitHub에서 이슈를 등록하면 본문과 첨부 파일이 공개됩니다. 긴 본문은 미리보기에서 복사해 붙여 넣으세요.
- [GitHub 계정 연결과 직접 제보](docs/github-account.md)를 설정한 서버에서는 앱에서 공개 이슈를 등록할 수 있습니다. 이때 민감한 정보를 가린 제목과 본문, GitHub 사용자 이름이 공개됩니다. 첨부 파일은 전송되지 않습니다.

## 다음 작업

- [사용 안내](docs/README.md)에서 티켓, 워크플로, 원격 접속과 명령줄 사용법을 찾아보세요.
- 영상 주제를 찾을 때는 봇에게 [국가별 검색 동향](docs/superpowers/specs/2026-12-29-daily-search-trends.md)을 물어보세요. 처음에는 모든 국가가 꺼져 있으므로 설정에서 원하는 국가를 먼저 켜세요.
- [영상 엔진](packages/video-engine/README.md)은 준비한 장면과 내레이션으로 MP4와 자막을 만듭니다. 첫 대화에서 받은 장면 제안을 영상으로 만들려면 장면 파일과 음성을 준비하세요.
- [매매 엔진](engine/ARCHITECTURE.md)에는 기본 자료형과 명령줄 도구가 있습니다. 전략 백테스트와 자동 주문은 [설계 단계](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md)에 있습니다.
- 소스에서 빌드하려면 [개발 환경 설정과 검사 방법](docs/development.md)을 따르세요.
- 앱과 패키지별 역할은 [저장소 구조](docs/development.md#repository-layout)에서 확인하세요.

## 기여와 이슈

- [버그 제보 양식](https://github.com/inho-team/pitter-releases/issues/new?template=bug_report.yml)에 버전, 운영체제, 화면, 재현 순서와 예상한 결과, 실제 결과를 적어 주세요. 본문과 첨부 파일에서 개인정보와 인증 정보를 지워 주세요.
- [기능 제안](https://github.com/inho-team/pitter-releases/issues/new)에는 하려는 일과 필요한 동작을 적어 주세요. 외부 기여자는 먼저 이슈로 변경을 제안하세요. 관리자가 해당 이슈에서 동의한 뒤에만 PR을 열어 주세요. [권리 유보 안내](RIGHTS.md)와 [기여 안내](docs/contributing.md)를 참고하세요.
- [구현 계획](docs/superpowers/plans/)의 체크박스는 작성 당시의 기록입니다. [보안](docs/security-review/NOTICE.md), [릴리스](docs/release-compliance/NOTICE.md), [아키텍처](docs/architecture/NOTICE.md) 자료는 검토할 때 쓰는 참고 목록입니다. 감사 결과나 법률 의견을 제공하지 않습니다.

## 라이선스

별도 조건이 적용되는 경우를 제외하고 Pitter 자체 코드, 문서, 자산에 대한 모든 권리를 유보합니다. 소스 공개로 추가 사용 권한을 부여하지 않습니다. 허용되는 이용과 기여 이용허락은 [권리 유보 안내](RIGHTS.md)를 참고하세요. [매매 엔진](engine/Cargo.toml)은 `UNLICENSED` 표기를 유지하며, 제3자 코드와 자산에는 기존 라이선스와 고지가 적용됩니다.

| 고지 문서 | 대상 |
| --- | --- |
| [packages/core-runtime/NOTICE.md](packages/core-runtime/NOTICE.md) | 공통 코드의 출처 |
| [packages/daemon/NOTICE.md](packages/daemon/NOTICE.md) | 터미널 실행 환경의 출처 |
| [packages/video-engine/NOTICE.md](packages/video-engine/NOTICE.md) | 비공개 저장소 `inho-team/videos`에서 가져온 영상 엔진 |
| [packages/cli/NOTICE.md](packages/cli/NOTICE.md) | pstack, oh-my-teams(MIT) 참고 |
| [packages/design/NOTICE.md](packages/design/NOTICE.md) | oh-my-design(MIT) 참고 |
| [apps/web/NOTICE.md](apps/web/NOTICE.md) | 엔진 로고(lobe-icons, MIT) |

[spikes/b0-orca/NOTICE.md](spikes/b0-orca/NOTICE.md)와 [spikes/d0-daemon/NOTICE.md](spikes/d0-daemon/NOTICE.md)에서는 실험에 사용한 Orca 코드의 출처와 조건을 확인할 수 있습니다.

---

## English

[한국어 안내](#pitter란) · [Try Pitter in 30 seconds](https://inho-team.github.io/pitter/?demo=1&lang=en) · [Website](https://pitter.iknow.run) · [Documentation](docs/README.md) · [Mobile design](docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md)

Pitter lets you work with AI bots in chat. A bot is an agent with a name and a role. Ask a bot to plan a video or review code in a connected project. The computer running the server stores your chats and settings. Your AI service can receive your requests.

### Install the desktop app

1. Find your [desktop installer](#다운로드와-설치) and `SHA256SUMS` under **Assets** in the [latest stable release](https://github.com/inho-team/pitter-releases/releases/latest). Each release provides only the files listed there.
2. Compare the installer's SHA-256 digest with its entry in `SHA256SUMS`. Stop if they differ.
3. On macOS, open the DMG and drag Pitter to Applications. On Windows, run the EXE. Windows may warn you about an unsigned installer.

### Start your first chat

1. Sign in to your agent on the computer where the agent will work.
2. Open Pitter and select your project folder.
3. Select **Create channel**. If you have no bots, choose **Add bot**, configure an agent, and reopen **Create channel**.
4. Name the channel and choose a bot. Check **Lead** and **Work locations and devices**, then select **Save**.
5. Send "Suggest three scenes for a 30-second video about a neighborhood bookshop on a rainy day." When the bot replies, ask "Write one sentence of narration for the first scene."

### Connect another device

See the [security guide](SECURITY.md) for local files, outgoing requests, controls and private vulnerability reporting.

Since v0.6.0, fresh Mac and Windows x64 installations start a local server. The v0.5.0 Windows app connects to a Mac and keeps that connection after an upgrade. See [server selection and recovery](docs/desktop.md).

A remote client uses one server at a time. Keep the host awake to access running tasks. Optional [computer sync](docs/peer-sync.md) shares existing records, including chats and extracted text, across the entire connected group. Files and running tasks stay on their original computer.

After the first upgrade to independent operation, pair your phones and computers again and review remote access permissions.

Only pair trusted phones using the server's one-time QR code. A paired phone can run commands and delete files without another PIN or passkey prompt. Revoke a lost phone on the server immediately. Review [notification previews](docs/phone-notifications.md#what-apple-and-google-can-see) before sending project details to Apple or Google.

### Next steps

The [video engine](packages/video-engine/README.md) renders prepared scenes and narration to MP4 and subtitles. The [trading engine](engine/ARCHITECTURE.md) includes core types and a CLI. Backtesting and automated orders are [planned workflows](docs/superpowers/specs/2026-12-25-pitter-trading-engine-design.md). To build Pitter, follow the [development guide](docs/development.md).

See the [repository layout](docs/development.md#repository-layout) for each app and package's role.

### Reports and proposals

Use the [bug form](https://github.com/inho-team/pitter-releases/issues/new?template=bug_report.yml) or [propose a feature](https://github.com/inho-team/pitter-releases/issues/new). Remove private data from reports and attachments. External contributors must propose changes in an issue first. Open a pull request only after a maintainer agrees in that issue. See the [contribution guide](docs/contributing.md).

[Plans](docs/superpowers/plans/) record past work. The [review guides](docs/knowledge-lookup.md#review-guides) are checklists. They provide no audit results or legal opinions.

On servers configured for [direct GitHub reports](docs/github-account.md), submitting from Pitter publishes the masked title and body with your GitHub username. Direct reports exclude attachments. Files you attach to a public issue on GitHub are public.

### Daily search trends for video research

Open **Settings → Daily search trends** or ask a bot in a channel or direct message. All countries start off. Run `pitter trends list`, enable a country with `pitter trends on KR`, then use `pitter trends summary` or `pitter trends show --geo KR --purpose video --json` after the next minute check. Stop with `pitter trends off KR`. See the [source limitations and privacy notes](docs/superpowers/specs/2026-12-29-daily-search-trends.md) and `pitter skills get pitter-trends`.

### License

All rights reserved for original Pitter code, documentation, and assets unless separate terms apply. Publication grants no additional license. See the [rights notice](RIGHTS.md) for what you may do and the contribution terms. The [trading engine](engine/Cargo.toml) remains marked `UNLICENSED`. Third-party materials retain their existing licenses and notices, listed in the [notice index](#라이선스).
