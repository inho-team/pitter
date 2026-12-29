# Verify an Android over-the-air update

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Use this checklist for release decisions. For build settings and commands, see [mobile update configuration](../apps/mobile/UPDATES.md).

## Verify the production channel

1. Verify the Expo account and production channel.
2. Install a matching native build before enabling updates. A new project URL, permission, module or native dependency requires a new build.
3. For JavaScript or asset changes, run the [local checks](#local-dry-run). The [Mobile update workflow](../.github/workflows/mobile-update.yml) runs on publication of a stable `mobile-ota-vX.Y.Z` release and targets Android. A push to `main` alone does not publish an update. Check the production channel before retrying.
4. Start the installed app online, allow the update to download, then restart and verify the change. Confirm that preview and development installations remain on their own channels.

## Upgrading paired devices and wake checks (#427 and #426)

Ship the matching server, web client and native mobile build together. The mobile build needs the new DeviceStorage signing methods. An over-the-air JavaScript update alone cannot add them. Older clients cannot open ticket-only sockets. Every replacement mobile socket checks registration and obtains a fresh single-use ticket. There is no fallback to a long-lived token on the socket.

A legacy pairing has no recorded public key. Its first successful signed request binds the presented key, so possession of a copied legacy credential before that first request is a migration risk. Revoke and pair again if a credential might already have been exposed. After binding, losing the private key or reaching 30 days of inactivity requires pairing again. Web keys belong to the browser profile and origin. Replay tracking and pending socket tickets are process-local.

Mobile keeps an open socket for up to one minute in the background. OS suspension or network changes can close it sooner. On return, web and mobile accept any valid server message within three seconds of the probe. Otherwise they replace the connection. The probe never replays a user action. Verify both short and long background intervals on iOS and Android after installing the matching build.

## Availability history

The server starts with no historical samples. It stores one observation per two-minute interval in daily UTC totals in the existing SQLite settings table. It counts only observed intervals over the current UTC day and the preceding 13 days. A stopped server contributes no observations. Until 720 intervals have been observed, the optional `alwaysOn` field is absent and the previous retry behavior applies. At least 80% connected observations qualifies a host as always on. This measures Orca reachability, not physical power state.

Intermittent hosts use two-minute checks and retries. Manual failure reports still trigger an immediate check. Mobile lists connected always-on worktrees first. Explicit host selections and local-only routing remain unchanged. Removing a host clears its recorded history.

## Local dry run

Run these checks at the repository root. They neither authenticate with Expo
nor publish an update. Set `PITTER_MOBILE_BASE_SHA` to the installed native
build commit and check out the proposed release commit.

```sh
node --test apps/mobile/scripts/update-config.test.cjs
node apps/mobile/scripts/update-config.cjs
node apps/mobile/scripts/update-plan.cjs "$PITTER_MOBILE_BASE_SHA" HEAD
```

The Mobile update workflow checks published stable `mobile-ota-vX.Y.Z` releases.
The planner reports one of three results.

- `ready` means bundle code or assets changed under `app/`, `src/` or `assets/`.
  Publishing still requires the [project settings and release credentials](../apps/mobile/UPDATES.md).
- `skip` means there is no bundle change, for example a test or documentation edit.
- `native` blocks automatic publication. Review the lockfile, dependencies,
  permissions, modules, plugins, build settings and native resources such as
  icons and OS translations. Unknown mobile inputs also stop automatic publication.

A lockfile change limited to direct local workspace links in the desktop or web
importer does not require a new Android binary. All mobile dependencies, shared
packages and snapshots still have to match. In app.json, only the version and
Android build number can differ. Changes to the planner and its tests
alone do not trigger an update. The installed runtime check always runs before publishing.

The planner compares the installed production build to the entire release.
Keep `PITTER_MOBILE_BASE_SHA` pinned to the native build across OTA releases.
After native changes, install a new production binary and verify its project,
channel and runtime fingerprint before advancing the base. Check the publish
job separately from verification and confirm receipt after restarting the app.
