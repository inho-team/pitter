# Pitter agent rules

Codex reads this file automatically. Claude Code imports it from [CLAUDE.md](CLAUDE.md), which also contains the rest of the project rules.

## Issues and pull requests

- Before starting new work, check `git log` on the latest `origin/main` and review recently merged PRs. If a change already resolves the issue, skip duplicate work.
- For each issue a PR resolves, include `Fixes #<issue-number>` in the PR body so GitHub closes it on merge. Use `Refs #<issue-number>` for partial work that leaves the issue open.
- If a PR has been continuously in GitHub's `DIRTY` state (merge conflicts) for more than 48 hours, rebase it, split it into smaller PRs, or close it before adding any new features.
- Until the 2027-03-01 launch, avoid new features unless they address P0, P1, or security issues. At least one of every three consecutive PRs merged into `main` must fix a bug, address security, refactor code, or improve tests. Check the two most recent merges before choosing the next PR.

## Portability

- Shared code, package scripts and tests must work from a clean checkout on Windows, macOS and Linux. Keep platform-specific behavior in the adapter that needs it. Use configuration, the OS and tool discovery for paths. Never require a particular user, drive, checkout location or global Git setting.
- Use Node path and filesystem APIs for local files, POSIX paths for protocol values, and argument arrays for child processes. Avoid shell-specific redirection and implicit script launchers. Run JavaScript fixtures with the current Node executable when a shebang is unavailable.
- Build fixtures in temporary directories. Exercise the same behavior without administrator rights, developer mode or locally installed editors. Keep real-device and licensed integration checks explicit. Preserve assertions when substituting native link types or executable layouts.
- Follow `.gitattributes` for line endings. Compare generated text consistently across checkouts and preserve byte-exact checks for binary data.
- For a portability fix, reproduce the failure on the affected OS and run the same regression on another OS locally or in CI. Report any unverified platform and any remaining failure separately.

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

## Reclaim completed worktrees

The task owner cleans up dedicated worktrees when work finishes, including investigations and verification runs without a PR. For merged PRs, the merging agent applies these checks before the steps below. A finished session alone does not prove completion.

1. Fetch `origin/main`. Check the task result, branch, HEAD, open PRs, handoffs, locks, sessions, processes and shared dependencies. Keep the primary checkout, explicitly retained copies and work still in use.
2. Investigate a dirty status. Compare staged, unstaged and untracked changes, including deletions and file modes, with the actual merged files and current main. Inspect ignored assets and local patches too. For squash merges, rebases or later edits, compare the relevant hunks and history. An ancestor check alone says nothing about uncommitted edits.
3. If every change is already integrated, do not create another backup or defer cleanup just because Git reports changes. Recheck the exact paths and contents immediately before clearing only verified duplicates and disposable task outputs. Never use a blanket reset, clean or forced removal. Preserve unique work and identify the specific remaining difference or dependency.
4. Remove the released worktree with `orca worktree rm` for Orca or `git worktree remove` for ordinary linked worktrees. Verify the path and applicable Git and Orca lists. Report removals and concrete blockers, then revisit deferred worktrees when released.

## After merging a pull request

The agent that merges the PR owns cleanup. Finish these steps before reporting completion. Limit cleanup to the merged task. A repository-wide sweep needs a separate request.

1. Fetch the latest `origin/main`. Confirm that the PR was merged into `main`, its merge commit is reachable from that ref, and its head belongs to this repository. For a squash or rebase, also compare the merged changes with the PR diff. Stop on missing or conflicting evidence.
2. Inspect the linked worktree, its branch and HEAD, uncommitted and untracked files, ignored local assets, and active sessions or processes. Keep the primary worktree and anything in use, ahead of the merged work, or holding local material. Recheck immediately before removal. Use Orca for an Orca-managed worktree and `git worktree remove` otherwise. Never force removal. Verify the worktree list. Then delete the task's local branch. Leftover local branches and worktrees seriously slow the computer down, so keep only what is needed. Delete a local branch only when no worktree or session uses it and either `origin/main` contains all its commits or its tip matches the head SHA of the merged PR. Keep the default branch and any branch with unmerged commits, and report why each one stays.
3. Remove the completed task's remote branch once it is unused. Skip default, protected, shared and long-lived branches, branches used as the head or base of any open PR, and branches still in use by another checkout or session. Check the live remote tip against the exact head SHA recorded on the merged PR. If the branch is already gone, cleanup is complete. If the SHA changed or the checks cannot be completed, keep the branch.
4. Print the remote, branch and verified SHA before deletion. Use an explicit lease so a concurrent push prevents deletion. With `branch` set to the short branch name and `head` to the verified full PR head SHA, run `git push --force-with-lease="refs/heads/$branch:$head" origin ":refs/heads/$branch"`. On rejection, recheck and report the reason. Never retry with an unconditional delete.
5. Verify absence with `git ls-remote --exit-code --heads origin "refs/heads/$branch"` (exit 2 means no match). Report what was removed and what remains, including the reason for each exception. Revisit deferred cleanup when the worktree or session is released.
