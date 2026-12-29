# Resume a goal and verify progress

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

A goal records progress and evidence across restarts. To restore files, use [file checkpoints](checkpoints.md) separately.

## Start and resume a goal

Start on the computer running Pitter. The default owner is the assistant. Pass `--member ID` for a bot, `--ticket KEY` for a ticket and `--worktree ID` for a local worktree where evidence can be checked. Replace `GOAL` below with the ID returned by `pitter goal list`.

```sh
pitter goal start --file - <<'DRAFT'
# Check the import
## Acceptance
- Existing files remain intact.
## Steps
1. Inspect the fixtures
2. Test the import
DRAFT
pitter goal list
pitter goal show GOAL --json
pitter goal step GOAL 1 --status doing
pitter goal evidence GOAL 1 --kind file --ref fixtures/input.txt
pitter goal step GOAL 1 --status done --note "Fixture checked"
pitter goal verify GOAL
pitter goal resume GOAL
```

## Verify progress

A completed step needs evidence. Add an optional SHA-256 hex digest for file content. Verification checks local files, changed paths and Git commit IDs. Links receive a syntax check only. Notes remain claims. Test and command references are never executed by verification. Rerun them separately after reviewing the target and record fresh evidence. A skipped step needs no evidence. Finishing or skipping every step closes the goal.

Pitter stores goals in the SQLite settings repository. After a restart, the first ordinary turn for each owner receives a private, size-limited progress summary. It grants no permissions and starts no work. Use `pitter goal resume GOAL` to inspect the full brief without consuming the reminder.

## Live guidance

Pitter watches Markdown under the data folder's `profiles`, `templates` and `prompts` directories. A file such as `templates/handoff.md` supplies a personal default until you save a draft in Pitter. Saved settings take priority. Bot folders contribute only AGENTS.md, CLAUDE.md, GEMINI.md and MEMORY.md. Skill roots under .agents, .claude, .codex and .hermes contribute SKILL.md. The next turn of an open conversation carries a reminder to reread relevant guidance. Changes to permissions, approvals, MCP, schedules and the admin lock require their usual explicit controls.

Events are grouped for 150 ms. Unavailable watchers fall back to two-second polling. Set `PITTER_LIVE_FILES=0` before starting the server to disable watching. Run `pitter update` on remote devices to refresh installed copies.
