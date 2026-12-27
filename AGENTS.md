# Pitter agent rules

Codex reads this file automatically. The rest of the project rules live in [CLAUDE.md](CLAUDE.md), and Claude Code imports this file from there, so the UI copy rules below have one source.

## UI copy

Write to the person, never about the system. Every string the user sees says what it means for them and what to do next. It never explains how Pitter is built, what a prompt asked for, or what a database, enum or state is doing.

- A button, screen title, toast, empty state or error message names a person-visible outcome and the next action. Never put prompt constraints, table or column names, row ids, enum values, internal state names, selectors, error ids, HTTP status codes, stack traces, JSON or model names in it.
- Do not advertise the stack or the architecture, and do not write slogans or exclamation marks.
- If a button seems to need a sentence under it, rewrite the label instead of adding the sentence.
- Empty states, errors and toasts say what happened and what to do next, in plain words. Follow the voice and terminology in [DESIGN.md](DESIGN.md) section 6 (Content and locales).
- Pitter is chat-first. Worktrees and workspaces are managed internally, and the user talks to bots in chat. Keep them out of chat-first copy; when a location matters, name the project, folder or branch the user chose.
- When you edit existing copy, fix mechanical defects only — a raw enum, an internal term, a leaked error string, a label that explains the system. Do not rewrite strings that were written on purpose in the same change.
- Before you finish, read every user-facing string in the diff as someone who has never seen the prompt, the schema or the code.

The checklist, examples and the self-review steps are in [.claude/skills/ui-copy/SKILL.md](.claude/skills/ui-copy/SKILL.md).
