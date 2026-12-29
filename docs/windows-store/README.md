# Validate a Windows Store package

[Documentation](../README.md) · [Build and maintain Pitter](../README.md#build-and-maintain-pitter)

**Validation only.** There is no public Store link or approved Partner Center identity yet. Never install, sign, submit or redistribute the CI artifact. It uses the temporary package name `Pitter.Validation`, publisher `CN=ms` and publisher display name `Pitter Validation`. A successful build establishes package structure only.

## Reproduce the Windows check

On a Windows x64 builder with PowerShell 7, use the same pinned Orca checkout and workspace dependencies as the Windows CI job. From the repository root run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm --filter @pitter/orca-client bundle
pnpm --filter @pitter/desktop dist:win-store
```

If the desktop bundle is already built, run `pnpm --filter @pitter/desktop pack:win-store`. [electron-builder AppX](https://www.electron.build/docs/appx/) is pinned to 26.18.0. Recheck the manifest, assets, ASAR launch and device tests on every builder upgrade. The four tile images under `apps/desktop/build/appx/` use the existing Pitter icon.

CI and stable tag builds retain `apps/desktop/dist/store/pitter-win-store-validation-x64.appx` for 14 days. Scheduled Nightly builds skip this step. Only the existing installers enter GitHub Releases and `SHA256SUMS`. The Store workflow has no submission or signing credentials.

The stable version in `version.json` must equal the desktop package version. With `setBuildNumber: false`, `X.Y.Z` becomes `X.Y.Z.0` regardless of CI run number. For example, `0.5.0` produces `0.5.0.0`. The PowerShell check opens the finished archive and checks that exact version, x64 identity, entry point, restricted capability, assets and remote client files. Confirm Partner Center accepts the intended major version and that the version advances before preparing a submission. Do not silently renumber a Store build.

## Review notes for certification

Pitter for Windows Store is a remote client. Open the app to see the connection screen. On an isolated review network, start the companion Pitter server on a Mac and enable Tailscale on both devices. Enter the Mac's HTTPS address, then complete pairing with the single-use code displayed by the server. Open a sample workspace, hide the window and click a test notification to return. Without a reachable server, the reviewer can inspect address validation and connection recovery only. Supply a sanitized walkthrough and a working review environment before submission.

The Electron desktop process requires `runFullTrust` for native tray controls, desktop notifications and optional global dictation. Dictation starts Windows PowerShell with a bundled script to access Windows UI Automation and SendInput. Confirm the actual microphone and speech data flow in the privacy review. The package forces remote mode before loading preferences, including after the Windows hosting changes in #403. It omits the local CLI, daemon, Node host, video engine and Android scrcpy resources. Review capabilities and disclosures again before enabling local hosting.

[Electron's Store flag](https://www.electronjs.org/docs/latest/api/process#processwindowsstore-readonly-windows) disables GitHub release polling, downloads, NSIS relaunch, rollback, track selection and update news. Windows supplies the package identity for toasts. The direct build keeps its shortcut ID. The Store configuration enables [embedded ASAR integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity) independently of the direct installer.

## Pending device checks

Use an approved installable test build and disposable Windows profiles. Record the OS build, package identity and version, observed results and redacted evidence for each case. All items remain open until checked on Windows.

- [ ] Launch from Start with ASAR integrity enabled. Verify the executable contains the ElectronAsar resource and that a second launch focuses the first window. Confirm the local server and startup-mode switch stay unavailable even with a saved local preference.
- [ ] Load the packaged `file:` connection page. Test HTTPS pairing, rejected cross-origin navigation and recovery to the connection page after loss of connectivity.
- [ ] Trigger a server toast with the window hidden. Check the app name, icon and click-to-focus behavior. Check tray open, change server, both close preferences, quit and Windows sign-out.
- [ ] Enable dictation, check the PowerShell child and insertion into a test editor, then disable it and check cleanup. Test denied microphone access.
- [ ] Keep default [AppData virtualization](https://learn.microsoft.com/en-us/windows/msix/desktop/flexible-virtualization). Test both a clean profile and an existing NSIS profile with sample settings. Compare `remote.json`, `desktop-options.json` and `window-state.json` in `%APPDATA%\Pitter` and the package's `LocalCache` before and after saves, restart, upgrade and uninstall. Record which values survive and whether re-pairing is needed. Resolve any loss before release.
- [ ] Verify the Store handles upgrade and no installer menu, track, status notice or GitHub release request appears. Recheck normal update and rollback on a separate direct installation.

## Owner actions before publication

- [ ] Choose an individual or company account, verify eligibility and costs, then complete the approved [developer onboarding](https://storedeveloper.microsoft.com/) and reserve a name.
- [ ] Prepare a separate submission build using the exact reserved display name, Identity Name, Publisher and PublisherDisplayName from Partner Center. Reconcile Application Id and toast identity. Keep the placeholder checks for CI. Verify the rebuilt package and version against the reservation.
- [ ] Prepare Korean and English descriptions, Developer Tools category, free pricing, age ratings, logos and screenshots containing sample data only. Verify the [privacy policy](https://pitter.iknow.run/privacy) covers pairing, settings, notifications and optional dictation.
- [ ] Attach review instructions and evidence, complete device checks, then obtain release approval. Submit the approved package manually and record certification results. Publish a verified Store link only after availability is confirmed.
- [ ] Record the owner's [direct signing decision](../desktop-release.md#windows-distribution) before closing #430.
