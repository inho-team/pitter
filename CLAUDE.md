# Claude Code adapter

The project rules live once in [AGENTS.md](AGENTS.md) and are shared with Codex. This file adds only what is specific to Claude Code.

@AGENTS.md

## Claude Code only

- Hooks: `.claude/settings.json` runs `node scripts/agent-guard.mjs --claude-pre` before Edit/Write/MultiEdit/NotebookEdit/Bash and `--claude-post` after edits (oxlint and prettier on the edited file). The git hooks (`.githooks`) still apply to commits and pushes; run `git config core.hooksPath .githooks` once per clone as AGENTS.md says.
- Skills: Claude Code loads `.claude/skills/<name>/SKILL.md`. Those files are generated mirrors of `.agents/skills/<name>/SKILL.md`; edit the canonical file and run `node scripts/lint-agent-skills.mjs --write`. Never edit a mirror directly.
- Repository layout anchor (checked by `docs/entry-guides.test.mjs`): [docs/development.md#repository-layout](docs/development.md#repository-layout).
