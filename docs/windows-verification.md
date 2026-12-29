# Windows verification for the v0.5.0 baseline

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

See the separate [v0.5.0 and candidate comparison](desktop-comparison.md) for packaged upgrade results.

These results cover the local x64 development package on Windows 11 Pro build 26300. The public v0.5.0 installer ran as a remote client. For current hosting support, see [server selection](desktop.md). Both files report the same version. Use the installer SHA-256 to distinguish them.

| Installer | SHA-256 |
| --- | --- |
| Public v0.5.0 | `842ce52586d4ddb13b4ecf343b6d5f61566b7ce59d75f7fd271b6e535e16783a` |
| Local development build | `afa46a3b23613a4f8aa145798e30e9c94169208e50f6d932c6257362ac73fa34` |

## Observations

- Installed the public app in a dedicated per-user directory. Installed the development build over it. Both installers returned zero, the installed app archive matched the development package, and the test profile retained its sample remote address. This used a fixture address without a live pairing.
- Ran 51 checks against the unpacked Windows application. These covered duplicate launches, port collisions, separate profiles, malformed configuration, Unicode paths, concurrent ticket writes, restart persistence, video failures, cancellation, and refusal before screen sharing.
- Reproduced a second process replacing the first process's CLI connection file. After gating startup on the Electron single-instance lock, launching four additional copies left the original server reachable.
- On the upgraded installation, four concurrent CLI clients completed 480 ticket reads in 99 seconds. The ticket survived a full restart. This was a short load test.
- The packaged Windows Hello helper reported availability and returned success after interactive verification in a disposable test window. No saved passwords were read.
- After integrating the upstream changes, the selected macOS suites passed 647 checks. The CLI suite passed 525 checks and skipped two. Type checking, lint, and formatting of the changed files passed. These source checks include later CLI text edits that are absent from the local Windows package.
- Suspended the physical PC with the server running. Windows recorded Kernel-Power events 42 and 107 and reported a wake timer as the wake source. The test observed a 56.9 second scheduling gap. After wake, the same port served the original ticket and accepted a second ticket. Network access to the PC recovered.
- Repeated 37 checks on the upgraded installation, including ticket concurrency and video job recovery. All 37 passed. The uninstaller then removed the test executable. A fresh development install returned zero and the archive hash matched. The Windows Hello helper rejected a zero window handle.
- The five browser smoke scenarios passed. Chromium and WebKit loaded both languages of the published privacy policy.
- The fresh installation passed four startup checks including a duplicate launch that left the original server on its port.
- The Windows screen helper produced a JPEG after manual approval. The first run ended before the test field received focus. In a second run the test driver clicked **Allow control** on the local test dialog, verified a JPEG, and sent `QA27` to a dedicated text field. The field matched and the helper exited. This test used local pipes. No screen frames were saved or sent to another device.

## Follow-up on 2026-12-27

The [upgrade with a live registration](desktop-comparison.md#windows-upgrade-with-a-live-registration) passed on Windows 11 x64 with a Mac server over Tailscale. That run covered ticket edits, restart and revocation.

## Remaining coverage

Test remote screen control over the network, including pointer input and the boundary around elevated windows. Run an extended soak test. Repeat on other supported Windows versions. For storage exhaustion, use a disposable limited-capacity volume. The existing invalid-output-path check covers a write failure but does not simulate a full disk.

The development installer is unsigned. The validation package predates the final CLI wording and upstream integrations. Rebuild and verify the release candidate before publishing an installer.
