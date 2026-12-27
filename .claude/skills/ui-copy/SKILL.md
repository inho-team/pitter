---
name: ui-copy
description: Write, review and fix text the user sees in Pitter — button labels, screen titles, toasts, empty states, errors and confirmations. Use before adding or changing any user-facing string, when a string might expose a prompt, schema, enum, internal state or implementation detail, or when reviewing a diff for copy.
---

# UI copy

Write to the person, never about the system. The person reading the screen never saw the prompt, the database schema, the enum or the code. Every string says what this means for them and what they can do next, and nothing about how Pitter is built or what it is doing internally.

The core rules also live in `AGENTS.md` so Codex loads them. This file holds the full checklist and the examples.

## Where the strings live

| Surface | Path |
| --- | --- |
| Web UI, English | `apps/web/src/i18n/messages/*.en.ts` |
| Web UI, Korean | `apps/web/src/i18n/messages/*.ko.ts` |
| Mobile UI | `apps/mobile/src/i18n/` |
| Server text that reaches a screen | `packages/protocol/src/i18n/` (English plus its Korean line) |

CLI output and logs stay in English and follow `CLAUDE.md`; they are not screen copy. The voice and terminology in `DESIGN.md` section 6 (Content and locales) apply to every string above.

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

## Fix only what is broken

When you edit existing copy, fix mechanical defects only — a raw enum, an internal term, a leaked error or stack string, a label that explains the system. Do not rewrite strings that were written on purpose in the same change; that review belongs in its own change. When in doubt, leave the wording and report it.

## Before you finish

Read every user-facing string in `git diff` on its own, as someone who has never seen the prompt, the schema or the code. Ask for each line:

- Does it name a person-visible outcome and the next action?
- Would it still make sense if Pitter were a completely different implementation?
- Does it use a word the user chose (project, bot, computer) rather than an internal one?

## Before and after

| Before | After | Why |
| --- | --- | --- |
| `Could not send: the approval policy is "ask" and the session is waiting for tool_call approval.` | `Could not send the message. Approve the bot's request, then try again.` | State name and tool call leaked. |
| Button `Create worktree and start bot`, caption `Runs the agent in an isolated git worktree on this computer.` | Button `Start bot` | The label explains the system; the worktree is internal. |
| `Saved to agent_sessions (id 42).` | `Bot created.` | Table and row id leaked. |
| Empty state `No rows where status = 'pending'.` | `No bot is waiting for an answer.` | Query and enum leaked. |
| `Pitter — AI-powered multi-device agent orchestration` | `Bots on your computers, in one place.` | Architecture claim and slogan. |
| `Select a worktree to continue this chat.` | `Choose a project to continue this chat.` | Chat-first: the worktree is managed for the user. |
