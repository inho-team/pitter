# Check legacy identifiers before migration

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Keep the compatibility names in the [rename design](superpowers/specs/2026-12-24-pitter-internal-rename-design.md) until the corresponding upgrade and rollback both pass. Review hits with `git grep -in krill -- apps packages scripts`. Separate active labels from identifiers, fixtures, and historical text before editing.

| Classification | Evidence | Action |
| --- | --- | --- |
| Visible defects | [Sample chat](../apps/web/src/api/mock-chat.ts) still names Krill. The [loose terminal group](../packages/server/src/hosts/hosts-service.ts) supplies a legacy name as well as an ID. | Use Pitter for product labels. Check the rendered context before changing a project name. Keep user data and protocol IDs intact. A migration prompt or an OS permission dialog must still identify the installed command or app. |
| Internal cleanup | [Terminal comments](../packages/server/src/terminals/terminal-agents.ts), test names, and disposable fixture paths | Rename incidental prose and examples when touching those files. Preserve tests that model older clients. |
| Persistent identifiers | [Data copy](../apps/desktop/src/old-data.ts), [keychain recovery](../apps/desktop/src/old-key.ts), [database copy](../packages/server/src/storage/store.ts), [terminal prefix](../packages/server/src/shared/terminal-id.ts) | Keep old data and readers for `krill.db`, the old application directory, and keychain names. Keep `krill:` session IDs, repository kind, and stored references stable. |
| Persistent installations | [Mac jobs](../packages/daemon/src/install/mac.ts), [Windows task](../packages/daemon/src/install/task-xml.ts), [connection scheme and build marker](../packages/daemon/src/protocol.ts), [screen app](../packages/screen-mac/Info.plist) | Keep both installation roots, pipe names, `krill-daemon://`, and the installed identities. Use the separate gates below. |
| Required aliases | [Launchers](../packages/cli/src/launchers.ts), [installer](../packages/cli/src/install.ts), [environment](../apps/desktop/src/prepare-process.ts), [completion markers](../packages/server/src/tasks/task-text.ts) | Keep the `krill` command, `KRILL_*` fallback, old task replies, ownership markers, and remote folders `krill-cli` and `krill\cli`. Keep **`krill.mjs`** in every remote update bundle. Older installers restrict filenames. |
| Required aliases | [Web bridge](../apps/web/src/bridge.ts), [desktop preload](../apps/desktop/src/preload.ts), [registered phone test](../packages/server/test/external.test.ts) | Keep both bridge names and the `krill_device` cookie reader. Preserve old headers while installed peers send them. |

## Compatibility checks

Run these from the repository root after installing dependencies.

```sh
pnpm --filter @pitter/cli exec vitest run test/install.test.ts
pnpm --filter @pitter/server exec vitest run test/external.test.ts
pnpm --filter @pitter/desktop exec vitest run test/preload-boundaries.test.ts test/old-data.test.ts
pnpm --filter @pitter/web exec vitest run test/bridge.test.ts
```

The fixtures cover a launcher using `KRILL_CONNECTION`, another update after the bundle changes, registration with the old cookie, and both directions of the old and new desktop bridge. A current bridge takes precedence. Run Windows launcher tests on Windows too.

Before withdrawing compatibility, use disposable installations to pair an older desktop with a current server, then a current desktop with an older server. Reopen each, load the project list, and check a conversation and a saved preference. Check that a previously registered phone reconnects and that revoking it rejects further requests. Test both command names after two updates and confirm an explicit `PITTER_*` setting wins over its legacy counterpart. Record build IDs, OS, and results without tokens. Fixture coverage alone does not qualify installed versions.

## Daemon upgrade and rollback

1. Test both a clean installation and an upgrade on each supported desktop OS. Back up the installed runtime, registrations, settings, and startup entries. If a Windows terminal is open, defer the migration. Keep the old task or launch agent recoverable.
2. Stage the candidate separately. Confirm authenticated attachment, matching registrations, and access to the intended host before retiring the old job. Prevent concurrent writes to the same data. Verify one startup owner after a reboot. Open a disposable terminal, reconnect, and check its history.
3. Simulate interruption before and after handoff. On failure, disable the candidate, restore the previous job and matching data snapshot, then verify reconnection and terminal history after reboot. Keep `dev.krill.daemon`, `krill-daemon`, and the original pipes until both paths pass.

## Mac screen upgrade and rollback

1. Keep the signed `krill Screen.app` and `dev.krill.screen` launch agent available. Test a fresh Mac profile and an upgraded profile with prior grants. Record the signing identity and bundle identifier. A changed identity requires new grants.
2. Test denial first. Without Screen Recording the candidate must not capture the screen. Grant Screen Recording and verify viewing. Without Accessibility, input must remain blocked. Grant Accessibility and verify input, then revoke access and retest. Check that turning off sharing blocks a new connection after login.
3. If authorization or reconnection fails, disable the candidate and restore the original signed app and job. Verify viewing and input under the original grants, requesting permission again where necessary. Confirm only the intended helper runs. Leave daemon identity and registration data unchanged throughout this test.
