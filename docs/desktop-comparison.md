# Desktop upgrade comparison on 2026-12-27

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

For current install options, see [desktop setup](desktop.md). This comparison records a past release candidate.

The public files came from [v0.5.0](https://github.com/inho-team/pitter/releases/tag/v0.5.0). Both matched the published SHA-256 sums and the release asset digests. The candidate came from [PR 403](https://github.com/inho-team/pitter/pull/403). These checks used disposable profiles. They did not change the release channel.

## Apple Silicon Mac

- The DMG digest was `abd2c32faa6969974c6d331b4df7da1f0b88ade3196fdc40c6ee37ec195b0ba2`. The copied app passed deep signature verification and Gatekeeper identified a notarized Developer ID.
- The public desktop started a local server. Its bundled CLI listed an empty workspace, created a Korean title with an emoji, moved the ticket to review and rejected an update to a missing ticket. The title and status survived a restart.
- The ad hoc signed candidate built at `a97f47f7e` opened a copy of the stopped public profile. SQLite advanced from user version 7 to 10 and passed `quick_check`. The existing ticket retained its title and status. The candidate saved a new status and retained it after relaunch.
- The public app reopened its untouched profile at version 7 while the candidate ran on the next available loopback port. Each CLI returned its own status for the same ticket. A fresh candidate profile started empty. A duplicate launch exited without changing the first server's CLI connection file. An invalid status left the ticket unchanged.

## Windows 11 x64

- The public installer digest was `842ce52586d4ddb13b4ecf343b6d5f61566b7ce59d75f7fd271b6e535e16783a`. It had no Authenticode signature. A clean launch from extracted files opened the connection page without creating a local Pitter database or CLI connection file. A silent per-user installation returned zero and its application archive matched the extracted package.
- The existing address in a disposable profile loaded a loopback HTTP fixture in the public app, including after installation. This exercises address selection. It does not establish a trusted device session.
- The [Windows CI installer](https://github.com/inho-team/pitter/actions/runs/52057416728) from `48d006e5c` had SHA-256 `f6f9fa666b548cb19538bd36ec405f2e3931416de856cd545c5e57b8068c4895` and no Authenticode signature. Installing over v0.5.0 returned zero. The installed app archive matched the CI ZIP and differed from v0.5.0. The bundled video engine and FFmpeg ran.
- The upgraded app reopened the saved address. Launching with `PITTER_REMOTE=0` started a local server and allowed ticket creation and editing. Removing the override reconnected to the original address. A new profile in a Korean path started locally and preserved its ticket after relaunch. A malformed remote settings file also fell back to local hosting.

## Final desktop code at `7eeceb15f`

- On the Mac, a new ad hoc build upgraded another copy of the public profile and listed the connection option in the English application menu and Korean tray menu. Three concurrent CLI clients created 12 distinct tickets. All 13 tickets were present on restart and SQLite passed its integrity check. All 367 desktop tests passed on a fresh run with default timeouts.
- On Windows, the [clean-install candidate](https://github.com/inho-team/pitter/actions/runs/52059626120) had SHA-256 `0c720b079189ffabb9f262d4d64d654a20439f21dcf3c55c943cb04e1cf77b70`. The installed archive matched the corresponding ZIP. Local startup, editing, restart, a previously configured loopback address, reopening a Korean-path profile and recovery from malformed settings passed. This artifact was built before the additional daemon coverage test.

## Windows upgrade with a live registration

On Windows 11 x64, the installed v0.5.0 client registered with a Mac server at `4e927c602` using a one-time code over Tailscale HTTPS. The server used a disposable profile and test Orca services. The client read and updated a ticket, restarted and updated it again without a new code.

Installing the `7eeceb15f` candidate over that installation returned zero. The application archive changed. The Mac saw the same registered device ID. The upgraded client read the previous edit and wrote another. After a Mac edit and a Windows client restart, the client read the Mac edit and successfully updated the ticket again. No local Windows database appeared. Revoking the registration on the Mac made the client request a new code.

## Limits

These desktop checks used hidden windows and test data. They do not establish behavior with a physical phone camera, elevated Windows applications or a production-signed candidate. See the [sync test record](peer-sync.md#verification-on-2026-12-27) and [earlier Windows hardware checks](windows-verification.md) for separate test runs.
