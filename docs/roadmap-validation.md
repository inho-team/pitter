# Run acceptance checks

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Run `pnpm check` first. Run `pnpm smoke:e2e` for the browser fixture and `swift test --package-path packages/screen-mac` on macOS. Record the commit, OS, device type and outcome for each exercise. Keep credentials, notification contents, audio and private repository data out of the report.

## Required smoke check (#299)

The active ruleset for `refs/heads/main` requires the `smoke` check from GitHub Actions. Keep the job name stable in `.github/workflows/ci.yml`. If it changes, update the ruleset before merging. Verify the effective rules with `gh api repos/inho-team/pitter/rules/branches/main`.

Run `pnpm smoke:e2e` without device credentials. Expect six passes and no skips for streaming, dictation, mail, phone pairing, approvals and computer QR scanning. On failure, inspect the `smoke-failures` artifact for the trace and screenshot. The live [mobile privacy check](mobile-store/README.md) runs separately.

## Independent computers and remote clients

Use the [hosting transition checklist](desktop-release.md#verify-the-windows-hosting-transition) for current release candidates. The [Windows verification record](windows-verification.md) covers the v0.5.0 baseline.

- On a clean Windows x64 development build and on macOS, launch twice and check that only one server owns the configured port. Repeat with a port already in use by a disposable fixture. Verify the fixture remains untouched.
- Upgrade a paired v0.5.0 Windows client. Confirm the remote address survives. Switch to local hosting, fully quit and reopen. Create a test ticket, switch back and verify the independent servers keep separate records.
- With sync disabled and only one registration, connect a phone and a second desktop to one server. Sleep the server, then wake it. Check loss of access, reconnection, ticket consistency and the state of an independent worker. Verify no other device silently starts hosting the shared data.

For [peer sync](peer-sync.md), use disposable profiles. Pair A and C with B. Enable group setup on all three, wait for A and C to connect directly and end setup. Turn off each in turn and edit the same ticket independently. Verify both surviving peers exchange edits, all three converge on reconnect and a deletion does not resurrect. Verify remote imports produce no job launches. Disconnect a link while changes are pending and verify no backlog reaches that endpoint. Test removal from every directly connected machine.

On a phone, register each server separately. Suspend the active one, check the new address and restart the phone app. Repeat with a draft, an unsent message, a pending upload and a revoked token. Confirm that none transfers to another computer.

## Review and delegation (#184, #185, #186)

- Use a paired phone and an authorized disposable repository. With the Orca window closed, start on the server computer, receive a notification on the locked phone, unlock and approve. Repeat with a request resolved elsewhere. Expect a refresh and no second decision. Relock during the preview fetch and verify that no decision leaves the phone.
- Hand the session to a second agent. Edit the handoff, add a line note to the diff, commit and open a PR. Use an intentionally failing check. Delegate the repair, decline the push once, and confirm that the remote head stays unchanged. Approve the exact new head and verify green checks.
- Import a test issue as a ticket. Queue implementation, review and repair with dependencies. Verify ordering, then follow the ticket to the approved PR and merge. Inspect cleanup candidates for the merged worktree and a merged branch without a worktree. Verify an orphan test server by listener, owner and command before stopping that server. Confirm active work remains untouched.

The browser fixture covers only part of these flows. Keep the parent roadmap open until the device and repository exercises pass.

## Team runs and computer input (#213, #214)

- Follow [Team runs](team-runs.md) with two working chats. Race both claims, check delivery and separate acknowledgments, then decline a wrap request and stop the run. Verify both sessions stop and worktrees remain. Restart with the switch unset and check that help and the route are absent.
- In a disposable desktop session, grant read access alone. Inspect a window and verify that input fails. With execution approved, hold a key and mouse button, trigger the global stop and verify release across chats. Check that only a local user can resume. Repeat with the stop shortcut unavailable and verify input stays disabled.
- On a paired Windows desktop, press Ctrl+Alt+Shift+F10 while Pitter is in the tray. Also test Ctrl+Alt+Shift+Esc if available. Check that the connected Mac pauses all chats and releases held input. Press again and verify it stays paused. Disconnect the network and check for a warning. The Windows shortcut needs a connection and does not arm the Mac. Use Control+Option+Command+Esc on the Mac if the stop is unconfirmed.

## Dictation and the assistant (#267, #268)

- On macOS and Windows, dictate into a scratch editor, cancel a second recording and change focus during a third. Check the target and clipboard after each attempt. Revoke accessibility access on macOS and confirm insertion fails with guidance. Check shortcut modes, model removal and the cloud opt-in notice.
- Dictate an assistant draft. Review before sending. Explicitly save a harmless preference, start a new conversation, edit the preference and then delete it. Check provenance and the next conversation after each change. Verify quiet hours, daily limits and pause with a test rule.

## Approvals and routing (#301, #302)

- Replay the fake push and agent flow in `packages/server/test/approval-phone.test.ts`. Check generic notification text, expired requests and a changed digest. Verify delivery requires fresh approval after a repair changes the commit.
- Exercise two hosts with one unavailable. Compare the dashboard and phone with the usage history. Missing, stale and failed samples must not produce a forecast. Approach the threshold in chat, assistant, workflow and CLI sessions. Check the next turn uses a signed-in fallback, reports the reason and pauses when all eligible engines are full.
