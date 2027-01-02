# Pitter documentation

Read the [security guide](../SECURITY.md) for private reporting, device access, local files and outgoing requests.

Start with [installation and your first chat](../README.md#english). For a particular version, check its [release notes and installers](https://github.com/inho-team/pitter-releases/releases). The guides here describe the code on this branch.

## Work with a bot

Give an agent a name, role, and instructions to create a bot. Choose a bot in a channel for a conversation. Assign a ticket when you want to track the result. Ticket keys use the form `PIT-12`. When a bot asks for a decision, open the ticket to reply.

A workflow can start on a schedule or when a ticket changes status. Use a review step to approve the result or return it for revision.

- [Choose which agents appear in the start menu](start-agent-menu.md).
- [Look up sources for an answer](knowledge-lookup.md) or [connect Google Calendar](google-calendar.md).
- [Review video edits in Studio](studio-agents.md) or [render prepared scenes and narration](../packages/video-engine/README.md).
- [Connect Pickle, Muse, Dots or another assistant](external-assistants.md) or [test experimental team runs](team-runs.md).
- [Export a private copy of your chats](chat-export.md) or [check app permissions](app-permissions.md).
- [Resume a goal](goals.md) or [inspect file checkpoints](checkpoints.md).
- [Review a pasted MCP server](mcp-server-review.md) and check [human approval rules](superpowers/specs/2026-12-27-human-approvals.md).
- [Recover missed calendar events](schedule-recovery.md) or [review CLI coverage targets](cli-coverage.md).

### Delegate work with the CLI

Install the Pitter CLI and agent skills on the connected computer. In a project, write the task instructions in `task.md`. This command starts a Codex task in a new worktree.

```sh
pitter task start --agent codex --title "Fix the order API tests" --body-file task.md --new fix-order-test
```

| Command | Use |
| --- | --- |
| `pitter task` | Delegate work, collect results, stop a task, or retry it. |
| `pitter session` | Start a chat, send messages, and read replies. |
| `pitter terminal` | Run a long-lived command and read its output. |
| `pitter browser` | Open and control a page in a separate browser space. |
| `pitter computer` | Inspect and control an app with permission. |
| `pitter ticket` | Create tickets and update their status and links. |

## Connect devices

- [Choose a server, share a screen, or recover an installation](desktop.md).
- [Sync records between computers](peer-sync.md) or [register a phone with multiple servers](peer-sync.md#phone-access).
- [Set up phone notifications](phone-notifications.md) or [open a registered device's localhost](host-forward.md).
- [Review PostgreSQL and Unity permissions](connection-trust.md).
- [Recover a daemon terminal](terminal-holder.md) and [inspect terminal history](analysis/terminal-grid-and-history.md).

## Build and maintain Pitter

- [Set up a development environment](development.md) and check the [design system](../DESIGN.md).
- [Report a problem or propose a change](contributing.md). Check the [rights notice](../RIGHTS.md) and [third-party notices](../README.md#라이선스).
- [Check demo screens automatically](qa-engine.md) and read the evidence of a run.
- [Inspect CI runs](ci.md), [publish desktop releases](desktop-release.md), or [prepare mobile updates](mobile-updates.md).
- Check the [Windows Store plan](windows-store/README.md) and [mobile store review draft](mobile-store/README.md) before preparing a submission.
- [Connect a GitHub account](github-account.md) to submit a report on a configured server.
- [Check a public bug report](bug-report-redaction.md) and [verify legacy identifiers](identifier-compatibility.md).
- [Run acceptance checks](roadmap-validation.md) or compare the [desktop upgrade results](desktop-comparison.md) with the [Windows v0.5.0 baseline](windows-verification.md).
- Review [mobile privacy declarations](mobile-store/privacy.md), [release readiness](release-compliance/README.md), [UI and UX](ui-ux/README.md), and [video production](video-production/README.md).

### Implementation references

- [Terminal dependencies and inline colors](terminal-and-color-tokens.md)
- [Server startup and failure isolation](domain-startup.md)
- [Protocol imports](../packages/protocol/README.md), [terminal palettes](../packages/protocol/TERMINAL-PALETTES.md), [SQLite storage](../packages/server/src/storage/README.md), and [Orca dependencies](architecture/orca-dependency-inventory.md)
- [Mobile sheets](../apps/mobile/sheet-api.md), [mobile update configuration](../apps/mobile/UPDATES.md), and [web bundle measurements](../apps/web/BUNDLE.md)
- [Unity adapter](../packages/game-unity/README.md), [video engine](../packages/video-engine/README.md), and [trading engine](../engine/ARCHITECTURE.md)

## Designs and historical records

[Design records](superpowers/specs/README.md) describe intended behavior. Check each document's status before relying on it. For example, compare the [trading design](superpowers/specs/2026-12-25-pitter-trading-engine-design.md) with the [implemented crates](../engine/ARCHITECTURE.md).

[Implementation plans](superpowers/plans/) and [analysis notes](analysis/) record work at the time of writing. Use the [review guides](knowledge-lookup.md#review-guides) as checklists. They provide no audit results or legal opinions.
