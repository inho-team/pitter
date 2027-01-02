---
name: dev-verify-pr
description: Run the right checks before committing and opening or merging a pull request in Pitter — affected tests, static checks, gitleaks, protocol schema check, lint ratchets (lint-limits, video-engine, sync-fs, type-escapes), coverage floors, guard registration, docs tests, PR body, and post-merge worktree and branch cleanup. Use when preparing a commit or PR, when a ratchet fails, when editing docs or rules, or when merging.
---
<!-- Generated mirror of .agents/skills/dev-verify-pr/SKILL.md. Edit the canonical file and run node scripts/lint-agent-skills.mjs --write. Do not edit. -->

# Verify and prepare a PR

## When to use

- Before any commit or push, and before opening or merging a PR.
- A ratchet failed (`lint-limits`, `lint-video-engine`, `lint-source-counts`, `lint-sync-fs`, `lint-type-escapes`) or you add a lint script.
- You edited docs, guides, README, AGENTS.md, skills or release files.
- You are the agent merging a PR (cleanup is part of done).

## One-time setup per clone

```sh
git config core.hooksPath .githooks
pnpm install --frozen-lockfile
pnpm --filter @pitter/desktop exec playwright install chromium-headless-shell
```

Without `core.hooksPath` the guard and affected tests never run on commit or push. Claude Code also gets `scripts/agent-guard.mjs` from `.claude/settings.json`; Codex and people rely on the git hooks.

## Commands by change

| Change | Command (repo root unless noted) |
| --- | --- |
| Before every commit | review the staged diff; `gitleaks git --staged --redact` |
| Types, lint, format | `pnpm check:static` (= `pnpm -r typecheck`, `pnpm lint`, `prettier --check .`) |
| Affected tests after staging | `pnpm test:affected --staged` (or the pre-commit hook); preview with `pnpm test:affected --dry-run` |
| Full local gate | `pnpm check` = typecheck + lint + prettier + `pnpm -r test` + `pnpm check:engine` |
| Docs, guides, rules, skills | `node --test "scripts/*.test.mjs" "docs/**/*.test.mjs"` and `pnpm lint` |
| `packages/protocol` Zod schemas | `pnpm api:schema --check`; regenerate with `pnpm api:schema`; `--release` only when cutting a release |
| Trading engine `engine/` | `pnpm check:engine` |
| Video engine `packages/video-engine/` | in that folder `cargo fmt --all --check`, `cargo clippy --locked --all-targets --target-dir out/target -- -D warnings`, `cargo test --release --locked --target-dir out/target`; `node --test packages/video-engine/scripts/notices.test.mjs`; build `node packages/video-engine/scripts/build.mjs` |
| Coverage | `node scripts/coverage.mjs` (floors: protocol 89, server 93, daemon 91, cli 93, browser 89, scene 80, mobile 55, desktop 80, web 60) |
| New guard script | list it in `scripts/guards.json` |

Electron desktop tests open windows and are reliable on macOS. The pre-commit hook skips them, and the `desktop` CI job runs the whole desktop suite on PRs that affect the app. CI runs the other PR jobs on Linux and adds `mac`, `video-engine` and `windows` on schedule or manual dispatch (`docs/ci.md`).

## What test-affected picks

Changed packages plus every workspace consumer (a web source change also runs the desktop tests). With `--staged`, as in the hook, the desktop part is `test:quick`, without the tests that open windows. `packages/protocol`, `packages/app-core`, `packages/core-runtime`, manifests, root config/scripts/workflows and unknown paths select the full suite. `.md` files are ignored unless under `src/`, `test/` or `fixtures/`, so docs-only work runs no package tests — run the docs guard command yourself. CI uses `--pr` on PRs and runs all Linux package tests on main.

## Lint ratchets (never grow a baseline silently)

- **lint-limits** — `.oxlintrc.limits.json`: max-lines 500 (blank/comment lines skipped), max-lines-per-function 200, complexity 20. Exceptions in `scripts/lint-limits.json` (production only; production budget 30, test/script budget 0). New violation fails. After reducing: `node scripts/lint-limits.mjs --ratchet` (or `--prune`). To grow an exception: `node scripts/lint-limits.mjs --raise '<exact key>'`, add a separate PR body line `--raise <exact key>: <reason>`, and remove another exception in the same PR. Touch rules → `node --test scripts/lint-limits.test.mjs`.
- **video-engine** — `scripts/video-engine-limits.json` holds the Rust ceilings for `packages/video-engine`: files over 500 lines of code (blank and comment lines skipped) and functions excused from `clippy::too_many_lines` per file. `lint-limits` runs it; no cargo needed. A listed file has 100 to 149 lines of room when its ceiling is recorded, so small edits pass; a new file over 500 or a new excused function fails. After a reduction: `node scripts/lint-video-engine.mjs --ratchet`. Raise a number only by hand, with the reason in the PR description.
- **sync-fs** — `scripts/sync-fs.json` counts synchronous `node:fs` calls per file in `packages/server/src`. A file may shrink, never grow; new files use `node:fs/promises`. After removing calls run `node scripts/lint-sync-fs.mjs --ratchet`. An unavoidable call goes through `packages/server/src/diagnostics/sync-fs.ts`, its number is raised by hand, and the PR description gives the reason. `packages/server/src/storage` is synchronous by design.
- **source-counts** — `scripts/source-counts.json` counts `process.env` reads outside a package's `src/env.ts` and values written into SQL text outside `identifier()`, per file under `src`. `lint-limits.mjs` runs it. A count may shrink, never grow. After removing some run `node scripts/lint-source-counts.mjs --ratchet`. Raise a number by hand only with the reason in the PR description.
- **type-escapes** — `scripts/type-escapes.json`: `as unknown as` outside tests needs a reviewed entry with a non-empty `reason`. So do `@ts-ignore`, `@ts-nocheck` and an `@ts-expect-error` without a reason, in tests as well; write `// @ts-expect-error <reason>` instead. Remove obsolete entries or the lint fails.
- **empty blocks** — oxlint `no-empty` rejects an empty block, including `catch {}`. Handle the error or say in a comment why it is safe to ignore. There is no baseline.

## Adding a guard script

- Name it `scripts/lint-<topic>.mjs` and add `scripts/lint-<topic>.test.mjs` with `node:test`.
- List every `scripts/lint-*.mjs` and `scripts/*.test.mjs` exactly once in `scripts/guards.json`; `scripts/guards.test.mjs` fails otherwise.
- Add the script to the `lint` script in root `package.json` so `pnpm check:static` runs it.

## Commit and pull request

- Commit subject `type(scope): summary`, English.
- PR body follows `.github/PULL_REQUEST_TEMPLATE.md`: Summary, `Closes #<n>` or `Refs #<n>`, change type, the five self-check items (UI copy, Chat-first, Secrets and personal data, Storage and compatibility, Verification), and Verification with the checks you ran and their results. Mark `N/A` only where inapplicable; if a platform or check was not run, say so and why.
- External contributors need a maintainer's agreement in the issue before opening a PR. AGENTS.md rules also apply (`Fixes #`/`Refs #`, `DIRTY` PRs older than 48 hours, one of every three merged PRs a bug fix, security, refactor or test).

## Docs and rules changes

- Link a new guide from `docs/README.md` and back; a new design record goes under `docs/superpowers/specs/` with a dated file name and title, date, status and scope.
- Run `node --test "scripts/*.test.mjs" "docs/**/*.test.mjs"` (README links, layout table, design records, offline encyclopedias). README Korean and English steps change together.
- Skills: repo skills live in `.agents/skills/<name>/SKILL.md`. Edit the canonical file, then run `node scripts/lint-agent-skills.mjs --write` to regenerate `.claude/skills/<name>/SKILL.md`; never edit a mirror. `pnpm lint` fails on a drifted mirror or a table mismatch in AGENTS.md.

## Reclaim completed worktrees

The task owner cleans up dedicated worktrees when work finishes, including investigations and verification runs without a PR. For merged PRs, the merging agent applies these checks before the steps below. A finished session alone does not prove completion.

1. Fetch `origin/main`. Check the task result, branch, HEAD, open PRs, handoffs, locks, sessions, processes and shared dependencies. Keep the primary checkout, explicitly retained copies and work still in use.
2. Investigate a dirty status. Compare staged, unstaged and untracked changes, including deletions and file modes, with the actual merged files and current main. Inspect ignored assets and local patches too. For squash merges, rebases or later edits, compare the relevant hunks and history. An ancestor check alone says nothing about uncommitted edits.
3. If every change is already integrated, do not create another backup or defer cleanup just because Git reports changes. Recheck the exact paths and contents immediately before clearing only verified duplicates and disposable task outputs. Never use a blanket reset, clean or forced removal. Preserve unique work and identify the specific remaining difference or dependency.
4. Remove the released worktree with `orca worktree rm` for Orca or `git worktree remove` for ordinary linked worktrees. Verify the path and applicable Git and Orca lists. Report removals and concrete blockers, then revisit deferred worktrees when released.

## Before merging a pull request

Read the `desktop` job for the latest head SHA. It is not a required check, so GitHub does not block the merge. Do not merge while it is failed, cancelled or running. A skipped job means that no desktop input changed.

## After merging a pull request

The agent that merges the PR owns cleanup. Finish these steps before reporting completion. Limit cleanup to the merged task. A repository-wide sweep needs a separate request.

1. Fetch the latest `origin/main`. Confirm that the PR was merged into `main`, its merge commit is reachable from that ref, and its head belongs to this repository. For a squash or rebase, also compare the merged changes with the PR diff. Stop on missing or conflicting evidence.
2. Inspect the linked worktree, its branch and HEAD, uncommitted and untracked files, ignored local assets, and active sessions or processes. Keep the primary worktree and anything in use, ahead of the merged work, or holding local material. Recheck immediately before removal. Use Orca for an Orca-managed worktree and `git worktree remove` otherwise. Never force removal. Verify the worktree list. Then delete the task's local branch. Leftover local branches and worktrees seriously slow the computer down, so keep only what is needed. Delete a local branch only when no worktree or session uses it and either `origin/main` contains all its commits or its tip matches the head SHA of the merged PR. Keep the default branch and any branch with unmerged commits, and report why each one stays.
3. Remove the completed task's remote branch once it is unused. Skip default, protected, shared and long-lived branches, branches used as the head or base of any open PR, and branches still in use by another checkout or session. Fetch the live remote tip. If the branch is already gone, cleanup is complete. Delete the branch only when `origin/main` contains all its commits or the tip matches the head SHA of the merged PR. A tip that differs from the PR head is not by itself a reason to keep the branch. If the tip has commits outside `origin/main` and does not match the PR head, or the checks cannot be completed, keep the branch.
4. Print the remote, branch and verified SHA before deletion. Use an explicit lease so a concurrent push prevents deletion. With `branch` set to the short branch name and `head` to the full SHA of the live remote tip verified in step 3, run `git push --force-with-lease="refs/heads/$branch:$head" origin ":refs/heads/$branch"`. On rejection, recheck and report the reason. Never retry with an unconditional delete.
5. Verify absence with `git ls-remote --exit-code --heads origin "refs/heads/$branch"` (exit 2 means no match). Report what was removed and what remains, including the reason for each exception. Revisit deferred cleanup when the worktree or session is released.

## Verify

```sh
node scripts/lint-agent-skills.mjs
node --test "scripts/*.test.mjs" "docs/**/*.test.mjs"
pnpm lint
```

## Forbidden

- `--no-verify`, `git commit -n`, `-c core.hooksPath=...`, editing `.git/hooks`; `AGENT_GUARD_SKIP=1` except an emergency explained in the commit or PR.
- Pushing `main` or `master`; growing a baseline without `--raise` and a reason.
- Claiming a check passed when it was not run.
