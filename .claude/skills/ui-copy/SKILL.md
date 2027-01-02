---
name: ui-copy
description: Write, review and fix text the user sees in Pitter — button labels, screen titles, toasts, empty states, errors and confirmations — and the locale, inline-color and phone UI rules around them. Use before adding or changing any user-facing string or Korean copy, when a string might expose a prompt, schema, enum, internal state or implementation detail, or when reviewing a diff for copy or translation.
---
<!-- Generated mirror of .agents/skills/ui-copy/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->

# UI copy

Write to the person, never about the system. The person reading the screen never saw the prompt, the database schema, the enum or the code. Every string says what this means for them and what they can do next, and nothing about how Pitter is built or what it is doing internally.

## When to use

- Adding or changing a button, title, toast, empty state, error, confirmation, push notification or any other string on screen.
- Writing or touching Korean copy, or a string the server words for the screen.
- A diff touches `apps/web/src/i18n`, `apps/mobile/src/i18n`, `packages/protocol/src/i18n` or `packages/protocol/src/push.ts`.

## Where the strings live

| Surface | Path |
| --- | --- |
| Web UI, English / Korean | `apps/web/src/i18n/messages/*.en.ts` and `*.ko.ts` |
| Mobile UI | `apps/mobile/src/i18n/` (`*.en.ts`, `*.ko.ts`, `text.ts`, `privacy.ts`, `server-text.ts`) |
| Server text that reaches a screen | `packages/protocol/src/i18n/` (English plus its Korean line) |

CLI output and logs stay in English (AGENTS.md); they are not screen copy. The voice and terminology in `DESIGN.md` section 6 (Content and locales) apply to every string above.

## What never appears in UI text

- Prompt constraints, instructions, system or developer messages ("the model was told to…", "approval mode requires…").
- Database names, table or column names, row ids, SQL, storage limits.
- Raw enum values, state names, error ids, selectors, HTTP status codes, stack traces, JSON.
- Architecture or stack claims ("multi-device orchestration", "AI-powered", "agentic workflow") and model or vendor names the user did not pick.
- Slogans, exclamation marks, and sentences that praise the product.

## How to write it

1. A button label is a verb and its object: `Start bot`, `Send message`, `Remove project`. If the button needs a sentence underneath to be understood, fix the label instead of adding the sentence.
2. An empty state says what is not there yet and the one next action: `No bots yet. Create a bot to start.`
3. An error says what failed and what to check or do next: `Could not reach the computer. Check that it is on and try again.` Name the thing the user knows — the computer, the project, the bot, the channel — not the internal record.
4. A toast says what changed: `Bot created.`, `Changes restored.` Not how it changed.
5. A confirmation names the target and the consequence: `Remove the project “notes”? Files on the computer stay in place.`
6. Pitter is chat-first: worktrees and workspaces are managed internally, and the user talks to bots in chat. Do not ask the user to pick or manage a worktree or workspace in chat-first flows. When a location matters, name the project, folder or branch the user chose.
7. Follow `DESIGN.md` section 6: a short, plain voice; its terminology table; English starts with a capital letter and otherwise uses sentence case.

## Korean voice and terminology

- `DESIGN.md` §6: 워크플로 (not 워크플로우), 작업 공간 (not 워크스페이스; keep `Linear 워크스페이스`), 받은편지함 (not 받은함), 봇, 끝남, 답 필요, 대기, 에이전트, 진행 중, 채널, 다이렉트 메시지, 활동, 컴퓨터, 백그라운드 앱 (no daemon/데몬), 맡긴 작업 (no worker/워커), 작업 위치.
- About four syllables for Korean status labels; particles match the final sound; relative times short (지금, 8분, 어제).
- `node scripts/lint-korean.mjs` fails on `워크플로우`, `받은함`, `워크스페이스` (outside `Linear 워크스페이스`), `krill Screen` and formal endings (`니다/합니다/한다/된다/…`) in `apps/{web,mobile}/src/i18n/**/*.ko.ts` and `packages/protocol/src/push.ts`.
- The lint does not scan `packages/protocol/src/i18n/**` or mobile files outside `*.ko.ts`. Apply the same voice there by hand.

## Fix only what is broken

When you edit existing copy, fix mechanical defects only — a raw enum, an internal term, a leaked error or stack string, a label that explains the system. Do not rewrite strings that were written on purpose in the same change; that review belongs in its own change. When in doubt, leave the wording and report it.

## Phone and color conventions that touch copy

- `apps/web` never imports `@pitter/mobile`, and `apps/mobile` never imports `@pitter/web`; strings shared by both go through `@pitter/protocol` or `@pitter/app-core`.
- In `apps/mobile`, do not use `react-native` `Modal` directly; use `CoveredModal` from `src/ui/app-lock` so the app-lock cover hides dialogs.
- No hex, RGB or HSL literals in inline styles. Use the sources in `docs/terminal-and-color-tokens.md` (theme tokens in `apps/web/src/theme/tokens.css`, skin badge colors, mobile `FIXED`). `apps/web/test/inline-colors.test.ts` fails on literals.
- A key that exists in both `apps/web/src/i18n` and `apps/mobile/src/i18n` has the same text and placeholders in both. `node scripts/lint-locale-drift.mjs` fails on a new difference. If the phone text is shorter on purpose, record the key in `scripts/locale-drift.json`. When a difference is gone, run the script with `--prune`.
- If a screen-check baseline in `docs/qa-engine.md` captures text you changed, update the baseline in the same PR and say so.

## Before you finish

Read every user-facing string in `git diff` on its own, as someone who has never seen the prompt, the schema or the code. Ask for each line:

- Does it name a person-visible outcome and the next action?
- Would it still make sense if Pitter were a completely different implementation?
- Does it use a word the user chose (project, bot, computer) rather than an internal one?
- Does the Korean follow the terminology table and the short polite voice?

## Verify

```sh
node scripts/lint-korean.mjs
node scripts/lint-locale-drift.mjs
pnpm --filter @pitter/web test -- inline-colors
pnpm --filter @pitter/web test -- i18n locale-parts
pnpm --filter @pitter/mobile test -- locale-parts server-text
```

## Before and after

| Before | After | Why |
| --- | --- | --- |
| `Could not send: the approval policy is "ask" and the session is waiting for tool_call approval.` | `Could not send the message. Approve the bot's request, then try again.` | State name and tool call leaked. |
| Button `Create worktree and start bot`, caption `Runs the agent in an isolated git worktree on this computer.` | Button `Start bot` | The label explains the system; the worktree is internal. |
| `Saved to agent_sessions (id 42).` | `Bot created.` | Table and row id leaked. |
| Empty state `No rows where status = 'pending'.` | `No bot is waiting for an answer.` | Query and enum leaked. |
| `Pitter — AI-powered multi-device agent orchestration` | `Bots on your computers, in one place.` | Architecture claim and slogan. |
| `Select a worktree to continue this chat.` | `Choose a project to continue this chat.` | Chat-first: the worktree is managed for the user. |
