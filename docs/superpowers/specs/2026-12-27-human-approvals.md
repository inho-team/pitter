# Human approval for assistant and workflow actions

[Design records](README.md) · [Documentation](../../README.md)

- Date: 2026-12-27
- Status: unspecified
- Scope: The original text defines decision rules without recording approval or release status.

## Actions that need a decision

Reviewed dictation can populate the assistant draft. Sending the draft and deciding an approval are separate user gestures. The assistant summarizes its plan and uses ask mode. Only trusted server code creates requests from pending Orca cards or concrete operations. The CLI and external adapters have no decision route.

| Risk | Examples | Handling |
| --- | --- | --- |
| Read | Session read, search, Git status | No additional approval |
| Reversible | Draft, local edit, local commit | No push. Existing in-app confirmations still apply |
| Irreversible | Merge, Git push, worktree or branch deletion, deploy, shell, unknown tool | Require a human decision. Only workflow Git and checked cleanup offer the authenticated iOS shortcut |
| External | PR, HTTP POST, browser submission, app control, email or channel send | Require destination and impact review in the app. Email remains read-only |

The server chooses operation identifiers. An arbitrary tool name or transcript cannot opt into a lower risk class. Unknown assistant commands require manual review. Browser script actions that can submit data, including clicks, key presses, uploads and evaluation, require review. Computer actions also retain the original app grant, foreground checks and emergency stop.

## Decision lifetime

An authenticated screen reads a request with `GET /api/v1/approvals/:id`. The response is private and non-cacheable. The decision uses `POST /api/v1/approvals/:id/decision` with the screen's token, digest and choice. A desktop session and each registered device receive distinct tokens. The server rechecks pending state and expiration after asynchronous validation, then consumes the request before releasing the waiting operation. Competing decisions fail. Requests and the last 100 outcomes are in memory. A restart invalidates every token.

The digest covers the plan and available target state. Git-backed operations include branch, head, status and text diffs. Incomplete or binary snapshots fail closed. Browser actions check page metadata, and app control checks the grant and last observed element identity. Changing the underlying page without changing its metadata is outside this check. An opaque Orca command is bound to the assistant workspace and card revision. If Orca reports a different worktree for that session, the server marks the pending request stale and sends no decision to the moved session. Pitter cannot inspect arbitrary effects inside the provider's shell or infer an unrelated repository from prose.

The server broadcasts `approvals.changed` without tokens. A denied, expired, canceled or stale request cannot dispatch the action. Request a new plan after changes. A successful decision resumes the originating operation once. Completion follows the existing session and workflow events. No microphone, notification text or remembered instruction supplies a decision.

## Repair after a failed check

A previously approved plan does not grant permission to publish later fixes. Before a repair push, the local CLI asks the user to confirm the PR URL, destination branch and new commit. The prompt requires an interactive terminal outside an agent session. A refusal leaves the verified repair in place so the next run can resume without dispatching the task again. After confirmation, Pitter checks the PR identity, base, remote head and local commit again. Merge still requires its own confirmation.

## Phone notifications

On a phone, the notification action checks the connection and lock again after fetching the preview. Disconnecting or switching credentials invalidates an in-flight decision. Reconnecting does not submit it again.
