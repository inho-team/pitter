# Publish or recover a desktop release

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

To restore an installation, go to [Recover a previous version](#recover-a-previous-version). For release preparation, complete the [acceptance checks](roadmap-validation.md).

## Publish a stable release

1. Edit `version.json` at the repository root. Set `version` to the next stable version, `versionCode` to an integer higher than both the last stable tag and any Android build already distributed, and `releaseDate` to the planned publication date. Mobile store submission is tracked separately in #289.
2. Run `node scripts/release-version.mjs sync` from the root. Review the desktop package version, Expo version and Android version code. Run `node scripts/release-version.mjs check` to check them against the source file.
3. Fetch the release tags and run `node scripts/release-version.mjs check vX.Y.Z` with the proposed tag. Both the version and the Android version code must increase. Run `pnpm check` and the platform tests, then commit the changes together for review.
4. After approval, start a full run on the reviewed main commit with `gh workflow run ci.yml --ref main`. Start the [stress runs](qa-engine.md#stress-runs) on the same commit with `gh workflow run qa-stress.yml --ref main`. Wait for both to succeed, then create and push the new tag at that commit. Never move a published tag or replace its installers. The release workflow checks the tag before building installers for Apple Silicon, Intel Mac and Windows x64. Configure the repository secrets `MAC_CERTIFICATE_BASE64`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for macOS signing and notarization.
5. Check the release notes and the seven assets on GitHub Releases in both repositories (see [Public release repository](#public-release-repository)). Verify the SHA-256 of each installer against both `SHA256SUMS` and the GitHub asset digest. The expected filenames are `pitter-mac-arm64.dmg`, `pitter-mac-x64.dmg` and `pitter-win-x64.exe`. The other three are the [background app bundles](#background-app-bundles) and their checksums.

The README points to [the latest stable release](https://github.com/inho-team/pitter-releases/releases/latest). Preparing a version leaves that link unchanged. After publication, open it signed out, confirm the tag and compare the available files with the list above. Check the [website downloads](https://pitter.iknow.run/#get) against the same assets. Drafts and nightly prereleases must leave the stable download page unchanged.

### Verify publication

The stable and nightly jobs compare all seven uploaded asset names and SHA-256 digests with the local files. An empty, missing or extra upload, an absent digest or a draft fails the job. A failed check after publication does not withdraw the release. Inspect the tag before taking recovery action. Never overwrite published installers.

The Intel step on v0.6.2 took 91 minutes and 3 seconds to prepare FFmpeg from scratch. The dedicated Intel cache workflow now checks restoration on a second runner. Investigate its logs if another cold build occurs. Nightly publication uses the same installer and upload checks. Both tracks check the latest full run of `ci.yml` on main for the exact release SHA before building. A full run is one from the Monday, Wednesday and Friday schedule or one started by hand. The run and all seven jobs (`check`, `mac`, `secrets`, `smoke`, `cargo-audit`, `video-engine` and `windows`) must succeed. Missing, skipped, pending and failed checks or an API error stop the build. Resolve the failure and rerun the release workflow against the same commit. A PR or push run cannot qualify a tag, because it skips macOS and Windows.

As of 2026-12-28 the main ruleset requires only `smoke`. The proposed ruleset change in #613 adds `check` and `secrets` from GitHub Actions. Repository administrators must apply that change separately. See [CI measurements and operations](ci.md).

### Background app bundles

A computer without the Pitter app can run only the background app, which provides its terminals and screen. [`background-app.yml`](../.github/workflows/background-app.yml) makes `pitter-background-win-x64.zip` and `pitter-background-mac-arm64.zip`, installs each on a clean runner, checks that it runs and removes it. It then runs the install command from settings against good and damaged downloads. The release waits for it. Pull requests that change the bundles run the same jobs.

`BACKGROUND-SHA256SUMS` lists both bundles. Never add them to `SHA256SUMS`. Installed apps rebuild that list from the three installers to check its signature, so another line would stop every automatic update.

Settings show a command that downloads the latest bundle with `curl` and installs it. The Mac bundle is signed ad hoc and not notarized. A copy downloaded with a browser is quarantined and macOS refuses to open it. After an update that changes `krill Screen.app`, macOS asks for its permissions again.

To make a bundle yourself, run `pnpm --filter @pitter/daemon pack:win` on Linux or macOS, or `pack:mac` on a Mac with Apple silicon.

### Recover an unpublished stable tag

If a build failed before publication and the workflow itself needed a fix, merge the fix into main. Check that neither repository has published the release. Run `gh workflow run release.yml --ref main -f tag=vX.Y.Z` with the existing tag. The tag must match the current version on main, point to a commit in its history and have passed full CI. The runners build that exact commit. Never move the tag. If only the second upload failed, rerun the failed publish job in the original run instead.

### Read an error from a shipped app

The desktop and background app bundles are minified and the packages contain no source maps. To find the source of a line and column in `main.mjs`, check out the release tag, run `pnpm --filter @pitter/desktop build` and use the `.map` file next to the bundle in `apps/desktop/out`.

## Public release repository

The app, the README and the bug report form use [pitter-releases](https://github.com/inho-team/pitter-releases), which stays public when the source repository becomes private. The publish job uploads the same signed files to the source repository first and to `pitter-releases` second. Clients up to v0.6.2 only read the source repository, so they need one release published there before it becomes private. After that they cannot find updates and need a manual download.

The app also reads two plugin lists from `main` there: `pitter-catalog.json` (official plugins) and `plugin-revocations.json` (blocked plugins). Change them there. Versions up to v0.6.9 read the copies in this repository, so make the same change here while those versions are in use.

The job needs `PITTER_RELEASES_TOKEN` in the `desktop-update-signing` environment. Use a fine-grained token limited to `pitter-releases` with Contents read and write, and record its expiry date. The job stops before publishing anything if the token is missing. If the second upload fails, rerun only the failed job. It keeps the existing release and compares its files again.

Public notes contain the signature and a changelog link. Generated notes stay in the source repository because they list internal pull requests. Update `CHANGELOG.md` in `pitter-releases` before pushing the tag.

## Verify the Windows hosting transition

See the separate [v0.5.0 and candidate comparison](desktop-comparison.md) for packaged upgrade results.

The v0.5.0 Windows app needs a Mac server. Installers since v0.6.0 can host on Windows x64. Before each release, test both a clean Windows x64 installation and an upgrade from a paired v0.5.0 client using the release candidate. Follow the [independent computer checks](roadmap-validation.md#independent-computers-and-remote-clients). Changing server mode does not migrate data.

Record the package digest and source commit for each candidate. Use separate profiles even when the version strings match. Fully quit v0.5.0, back up its data directory and test the upgrade on a disposable copy. Check ticket IDs and status after restarting the candidate. For rollback, restore the untouched backup with the matching old binary. Never open an upgraded database with the older app. Use fresh identities for [computer sync](peer-sync.md) tests.

Once the stable installers are available, verify their roles against the release notes. Update the README, mobile pairing and notification guides, and the homepage connection and download sections together. Check both download buttons against the published assets. A local build can have the same version number as a public installer.

## Nightly and workflow access

Scheduled Nightly releases are off by default. After signing, notarization and publication have been approved, set the repository Actions variable `PITTER_NIGHTLY_ENABLED` to `true`. Removing the variable disables subsequent scheduled runs.

Nightly builds use the next patch version and the main commit timestamp as the prerelease suffix. Only the temporary desktop package changes. The release workflow grants write access to the publishing job. When updating an external Action, check the upstream release tag and update both the pinned 40-character commit SHA and the version comment.

Each job in the release and Intel FFmpeg workflows has a time limit. The Intel Mac limits are 180 minutes because successful runs have taken up to 122. `nightly.yml` calls the release workflow and inherits its limits.

## Windows distribution

GitHub Releases still distributes the unsigned NSIS installer. ZIP and NSIS retain self-update and the recovery steps below. The [Store validation build](windows-store/README.md) is an unsigned, remote-only AppX with placeholder identity. CI and stable releases keep it as a separate workflow artifact. Store installations will use Microsoft Store for updates and recovery. Never run an NSIS rollback over a Store installation.

**Stage 2 is deferred pending the owner's decision.** Revisit direct EXE signing if account, policy or certification blocks the Store route, or if rising direct downloads and reported SmartScreen blocks justify the expense. No provider, purchase or signing change is approved. Record the date, evidence, eligibility, cost and owner decision here before closing #430.

## macOS self-update

Choosing **Update** on macOS checks the downloaded disk image again and copies the app next to the installed one. The copy must have a valid signature from the same team as the running app, Apple notarization, the Pitter app identifier and the offered version. Pitter then quits, replaces itself and opens again. The previous app is kept in a hidden `.pitter-update-*` folder beside it until the new version has loaded its first window. If macOS cannot open the new app, the previous one is put back. Going back from the unsaved changes question cancels the installation.

Pitter opens the disk image instead, as earlier versions did, when it cannot write to its own folder, runs from a disk image or a quarantined location, has no Developer ID signature, or already failed to install that version. Versions without this change also need one manual installation.

Before a release, upgrade from the previous signed build on Apple Silicon and Intel, and from the Intel build under Rosetta. Confirm that the new version opens and that macOS does not ask for keychain access.

## Unattended updates

Both options are off by default and are on the update page of the settings.

- **Install when idle** installs a downloaded update after 10 minutes without keyboard or mouse input. It waits while an agent, task, workflow, SSH terminal, file transfer, video job or browser download is active, while audio plays, and while a page or an editor holds unsaved text. On Windows, open local terminals also delay it because the installer replaces the program that runs them. Pitter checks again after preparing the new version. It tries each version once and shows no window if that fails, so the update stays available to install by hand. If macOS cannot replace the app, it does not open the disk image.
  With the same option, Pitter also looks for a new version each time it starts and installs it before the window opens. The start window shows the download and has a button to open Pitter without waiting. Pitter opens normally if no answer arrives within 2.5 seconds, if the download stands still for 15 seconds, or if that version was already tried. On Windows it does not install at startup while terminals from an earlier run are still open.
- **Update linked computers** sends the daemon inside the app to a linked computer whose daemon is older, one computer at a time. It skips a computer while its agents work, while its screen is open in Pitter, and when either build number is unknown. After a failure it does not try the same daemon again. The update button in the settings still works.

## Startup

The start window (`apps/desktop/assets/splash.html`) opens before the server starts and closes when the main window is ready. Its picture is `splash.webp` in the same folder, 1200×675. Replace that file to change the picture for a release. Nothing is loaded from the network.

Pitter keeps the times of the last 20 starts in `startup-times.json` in the data folder, in milliseconds since the process was created. `splash` is when the start window appeared, `server` when the local server was ready and `painted` when the main window appeared. The file holds no paths or names, so it can be attached to a report about a slow start.

## Recover a previous version

Save your work and back up the app data before reinstalling. An older version may not understand a newer database. Restoring the executable does not restore the database. If startup reports an unsupported database version, quit and use a compatible build. Keep the original data and any quarantined database intact.

If the app opens, choose **Pitter → Open Previous Installer…**. Check the version and confirm. Pitter verifies the saved SHA-256 before opening the file. On macOS, quit Pitter and move the app from the disk image to Applications. On Windows, quit Pitter and follow the installer prompts. Check the version after reopening.

If the app cannot open, follow these steps.

1. Find the Pitter data directory at `~/Library/Application Support/Pitter` on macOS or `%APPDATA%\Pitter` on Windows. The pending target is in `pending-update.txt` until the first window loads and Pitter checks the running version. Find an earlier compatible version in the JSON history in `verified-release.txt`.
2. Check the saved file with `shasum -a 256 "installer-path"` on macOS or `Get-FileHash -Algorithm SHA256 -LiteralPath 'installer-path'` in PowerShell. Compare the result with the value after `sha256:` in the entry's `digest`. Never run a file whose hash differs.
3. If the installer is missing or the file or receipt is untrusted, get a known good installer and checksum from [official releases](https://github.com/inho-team/pitter-releases/releases). Follow the platform instructions above.

Turn off automatic downloads or return to Stable until a fix is available. Release managers should withdraw the affected release and publish a higher version. Pitter never downgrades automatically.

After verifying a download, Pitter retains at most two records, prioritizing the new installer and the running version. It removes an older installer only if its managed path and digest still match, and removes the directory only when empty. A manual install or a legacy hash-only receipt may have no saved installer.

## Intel FFmpeg cache

The Intel FFmpeg cache workflow runs on main when its setup changes, or by hand. It has no schedule.
Start it on the day of a release and wait for both jobs before pushing the tag:

```bash
gh workflow run intel-ffmpeg.yml --ref main
```

GitHub removes a cache that has not been used for seven days, and a Homebrew, macOS
or Xcode update changes the key. An earlier run may therefore no longer help. With a
valid cache the workflow takes about two minutes, otherwise about 80. If you skip it,
the release still builds, but its Intel job may prepare FFmpeg from scratch.

The former schedule ran twice a week for about 78 minutes. At $0.062 a minute that
was about $4.85 a run, or $39 to $45 a month on a private repository. Now a cold build
costs about the same once per release, and only when no valid cache exists.

The first job builds the SDK on a miss. A second Intel runner must restore and
validate it without installing anything. Check the preparation step for elapsed
seconds. The previous uncached Intel install took 95 minutes in
[the v0.6.0 recovery build](https://github.com/inho-team/pitter/actions/runs/52219283286/job/161481124965).

Intel FFmpeg can reference its own libraries by absolute path. The cache
records each keg's installed version. On restore the runner links missing
versioned Cellar paths and opt paths, preserving existing installations.
If verification fails, it removes the links it created before falling back.

Only the Homebrew FFmpeg keg and its runtime dependencies are saved. Release
tags read the default branch cache and never save it. The key includes the
setup files, macOS and Xcode versions and Homebrew formula versions, revisions
and source checksums. An unavailable or invalid SDK falls back to Homebrew
during release. If the verification job fails, inspect the logs, remove the
affected `intel-ffmpeg-x64-` entry from Actions caches and rerun the workflow
on main. Apple Silicon keeps the normal Homebrew installation.

## Desktop update signature

The first release built with this change embeds an Ed25519 public key. Previously shipped clients continue their original checks. They cannot verify this signature until they have installed a build with the key. There is no retroactive signature on v0.6.2. OS signing and notarization are separate.

Only the publish job uses the desktop-update-signing environment. It allows main for scheduled builds and version tags matching v*.*.* for stable releases. The PITTER_UPDATE_ED25519 environment secret contains a base64 PKCS#8 key. Do not copy it to repository secrets, an installer or a local configuration file. Release maintainers must restrict rights to create version tags and edit workflows. Compromise of the signing job or its environment can still authorize malicious downloads.

The signature covers the UTF-8 bytes of pitter-update-v1, a newline, the tag, another newline and the exact SHA256SUMS file. The lines use lowercase SHA-256, two spaces, the installer name and LF in Apple Silicon, Intel Mac and Windows x64 order. The first line of the release notes is an HTML comment carrying the versioned signature. Never remove it while editing notes. The app reconstructs those lines from uploaded digests, verifies the signature before offering the update and rechecks the downloaded bytes. A missing signature, unknown format, changed tag or altered installer digest blocks the offer. The contents of the prose notes are not signed.

For planned rotation, generate the replacement offline or in memory and register it under a second environment secret. First publish a transition client that trusts both pinned public keys and still signs with v1. Give the new key a distinct marker, such as pitter-update-v2. During migration include the old marker first for old clients and use a separate transport for the new signature if both are required. After migration switch the signer and remove the old secret and trust entry. Clients that never received the transition need a manually verified installer. If the old key is compromised, disable publication, revoke its secret and distribute a trusted replacement through an independently verified channel.
