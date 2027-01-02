# Agent guard hooks

`scripts/agent-guard.mjs` is the single source of truth for both git hooks (used by Codex, Claude Code and people alike) and Claude Code hooks. It has no dependencies, never edits files and only blocks and reports.

## Enable once per clone

```sh
git config core.hooksPath .githooks
```

Claude Code reads `.claude/settings.json` on its own: `PreToolUse` guards Write/Edit/Bash, `PostToolUse` runs the light check on the edited file.

## What is blocked

- `.env` and `.env.*` (`.env.example`, `.env.sample`, `.env.template` are allowed), private keys and signing files (`*.pem`, `*.key`, `*.p8`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.mobileprovision`), `google-services.json`, `GoogleService-Info.plist`, `push-keys/`, SSH private keys and local SQLite files (`*.db`, `*.sqlite*`).
- Edits that delete or change lines of `packages/server/src/storage/migrations.ts`. Add the next migration version instead.
- Pushing `main` or `master`, and hook bypasses (`--no-verify`, `git commit -n`, `-c core.hooksPath=...`, writing `.git/hooks`).
- Common secret shapes (private key blocks, AWS/GitHub/Slack/Google/API tokens) in staged additions and in Write/Edit content.

## Light check after a change

Only changed files are checked: `oxlint` when `node_modules` is installed, then `prettier --check` for the file types this repository formats. A missing tool is skipped with a note, and merge commits skip this step. CI still runs the full `pnpm check` and gitleaks.

## Affected tests

After the guard passes, the pre-commit hook runs `node scripts/test-affected.mjs --staged`. It selects tests from the index and executes them on the working tree. A failure blocks the commit. Merge commits skip this step. Desktop tests that open Electron windows do not run here. The `desktop` job runs them on macOS for every pull request that affects the desktop app. Preview with `pnpm test:affected --staged --dry-run`. If you already have custom Git hooks, chain this repository’s pre-commit hook from your existing hooks directory instead of replacing it.

## Exceptions

- Example env templates, and test placeholders that carry no real key material, are allowed.
- Emergency bypass only: `AGENT_GUARD_SKIP=1 git commit ...` (or `git push`). Say why in the commit message or pull request; never use it for secrets or for pushing main.

See also the secrets and personal-data rules in `AGENTS.md`, the [dev-security](.agents/skills/dev-security/SKILL.md) skill, and the allowlist in `.gitleaks.toml`.
