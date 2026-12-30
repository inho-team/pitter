# Pitter design records

[Documentation](../../README.md) · [Design system](../../../DESIGN.md) · [Implementation plans](../plans/README.md) · [Analysis](../../analysis/README.md)

Read the status as a record of the decision on that date. Approval covers the stated scope. Implementation can refer to a branch or a single stage. Check [release notes](https://github.com/inho-team/pitter-releases/releases) for shipped behavior.

Earlier records use the former product name `krill`. Keep historical examples, file names, and protocol identifiers intact. Use `pitter` for new commands. See [identifier compatibility](../../identifier-compatibility.md) before changing an integration.

## Product and interface

| Design | Date | Recorded status |
| --- | --- | --- |
| [Original product scope](2026-12-18-krill-design.md) | 2026-12-18 | historical draft |
| [Completing work outside the Orca window](2026-12-23-krill-roadmap.md) | 2026-12-23 | draft |
| [Work completion and review (M1 to M5)](2026-12-23-krill-finish-work-design.md) | 2026-12-23 | draft |
| [Migration from krill to Pitter](2026-12-24-pitter-internal-rename-design.md) | 2026-12-24 | decision |
| [Keychain migration](2026-12-26-pitter-keychain-item-design.md) | 2026-12-26 | implemented |
| [UI checks (U1)](2026-12-26-pitter-design-check-design.md) | 2026-12-26 | approved |
| [Work and disk cleanup](2026-12-25-pitter-tidy-design.md) | 2026-12-25 | partially implemented |

## Mobile and remote access

| Design | Date | Recorded status |
| --- | --- | --- |
| [Progressive web app (B5)](2026-12-19-krill-b5-pwa-design.md) | 2026-12-19 | approved |
| [Phone and tablet controls](2026-12-20-krill-remote-parity-design.md) | 2026-12-20 | approved |
| [Native app for phones and tablets](2026-12-23-pitter-mobile-app-design.md) | 2026-12-23 | final |
| [Mobile pairing and read-only lists (A0)](2026-12-24-pitter-mobile-a0-connect-design.md) | 2026-12-24 | final |
| [Remote screen viewing and control](2026-12-19-krill-screen-design.md) | 2026-12-19 | approved |
| [Simulator and emulator pane](2026-12-19-krill-emulator-design.md) | 2026-12-19 | approved |
| [Windows terminal daemon](2026-12-19-krill-daemon-design.md) | 2026-12-19 | approved |
| [Agent status in daemon terminals](2026-12-20-krill-agent-status-design.md) | 2026-12-20 | approved |
| [Browser tabs and control](2026-12-19-krill-browser-design.md) | 2026-12-19 | approved |
| [SSH, file transfer, databases, and Windows remote access](2026-12-25-pitter-connections-design.md) | 2026-12-25 | approved |

## Bots and delegated work

| Design | Date | Recorded status |
| --- | --- | --- |
| [Team agent requirements](2026-12-20-krill-agent-requirements.md) | 2026-12-20 | requirements |
| [Assistant participation in teams and workflows (B1 and B2)](2026-12-25-pitter-assistant-as-bot-design.md) | 2026-12-25 | implemented |
| [Main conversations and work sessions (M6)](2026-12-25-pitter-bot-main-session-design.md) | 2026-12-25 | implemented |
| [Tools created by bots](2026-12-25-pitter-bot-tools-design.md) | 2026-12-25 | partially implemented |
| [Delegation from a bot's folder](2026-12-26-pitter-bot-workers-design.md) | 2026-12-26 | implemented |
| [Work floor](2026-12-26-pitter-work-floor-design.md) | 2026-12-26 | partially implemented |
| [Work methods (W1)](2026-12-25-pitter-work-methods-design.md) | 2026-12-25 | implemented |
| [Stopping and closing sessions](2026-12-25-pitter-session-stop-design.md) | 2026-12-25 | implemented |
| [Stopping delegated tasks and cleaning up (O1)](2026-12-25-pitter-task-stop-design.md) | 2026-12-25 | approved |
| [Human approval for assistant and workflow actions](2026-12-27-human-approvals.md) | 2026-12-27 | unspecified |
| [Connecting Pickle, Muse and Dots](2026-12-30-pitter-assistant-connect-design.md) | 2026-12-30 | in progress |

## Commands and skills

| Design | Date | Recorded status |
| --- | --- | --- |
| [Ticket commands (stage 1)](2026-12-19-krill-cli-tickets-design.md) | 2026-12-19 | approved |
| [Device, worktree, and session lookup (stage 2)](2026-12-19-krill-cli-lookup-design.md) | 2026-12-19 | approved |
| [Session and message commands (stage 3-1)](2026-12-19-krill-cli-messages-design.md) | 2026-12-19 | approved |
| [Terminal commands (stage 3-2)](2026-12-19-krill-cli-terminals-design.md) | 2026-12-19 | approved |
| [Commands on remote devices (stage 4)](2026-12-20-krill-cli-remote-design.md) | 2026-12-20 | approved |
| [Task delegation commands (stage 5)](2026-12-20-krill-cli-tasks-design.md) | 2026-12-20 | approved |
| [Chat visuals and Markdown (stage 6-1)](2026-12-20-krill-chat-visuals-design.md) | 2026-12-20 | approved |
| [Computer control commands (stage 6-2)](2026-12-20-krill-cli-computer-design.md) | 2026-12-20 | approved |
| [CLI coverage and screen capture](2026-12-26-pitter-cli-parity-design.md) | 2026-12-26 | approved |

## Knowledge and accounts

| Design | Date | Recorded status |
| --- | --- | --- |
| [Knowledge library and wiki](2026-12-25-pitter-wiki-design.md) | 2026-12-25 | decision |
| [Google Drive connection](2026-12-26-pitter-google-drive-design.md) | 2026-12-26 | approved |
| [Gmail, Naver, and Outlook accounts](2026-12-26-pitter-mail-design.md) | 2026-12-26 | approved |
| [Daily search trends](2026-12-29-daily-search-trends.md) | 2026-12-29 | unspecified |

## Scenes and engines

| Design | Date | Recorded status |
| --- | --- | --- |
| [Interactive 3D scenes](2026-12-25-pitter-3d-tab-design.md) | 2026-12-25 | approved |
| [Video rendering](2026-12-25-pitter-video-engine-design.md) | 2026-12-25 | implemented |
| [3D scenes in rendered video](2026-12-25-pitter-video-3d-design.md) | 2026-12-25 | implemented |
| [Charts, strategies, alerts, and automated trading](2026-12-25-pitter-trading-engine-design.md) | 2026-12-25 | draft |
