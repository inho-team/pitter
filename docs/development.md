# Build and check Pitter

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Read the [contribution guide](contributing.md) before preparing an external patch. To install a published app, use the [desktop installers](../README.md#다운로드와-설치).

## Prepare the tools

- Install Node.js 24 or later and pnpm 10.32.1 as specified in [package.json](../package.json). [CI](../.github/workflows/ci.yml) uses Node.js 26.
- Use macOS for the full check. Windows x64 supports the desktop build and [platform checks](desktop-release.md#verify-the-windows-hosting-transition).
- Install Rust with rustup. The [trading engine](../engine/rust-toolchain.toml) and [video engine](../packages/video-engine/rust-toolchain.toml) pin their toolchains and components.
- For video tests, install FFmpeg. On macOS, run `brew install ffmpeg`.

## Build the web and desktop apps

The first build fetches and verifies a pinned Orca archive. For an offline build, set `PITTER_ORCA_ARCHIVE` to the absolute path of the [archive](../packages/orca-client/NOTICE.md) before building. The build works without a running Orca app.

```sh
git clone https://github.com/inho-team/pitter.git
cd pitter
pnpm install --frozen-lockfile
pnpm build
```

To test the local desktop build, run `pnpm --filter @pitter/desktop exec electron .`. For a [first chat](../README.md#start-your-first-chat), pair with the running Orca app. To disable pairing and connections, set `PITTER_ORCA=off` before launch. See [Orca dependencies](architecture/orca-dependency-inventory.md#running-and-building) for the effects on existing terminals and SSH.

## Run checks

Install the Chromium headless shell before the desktop tests.

```sh
pnpm --filter @pitter/desktop exec playwright install chromium-headless-shell
pnpm test
```

`pnpm test` (also `pnpm test:affected`) selects packages from staged, unstaged and untracked files. It includes dependent packages and the desktop build for web source changes. Shared configuration and unknown paths trigger all workspace tests. Use `pnpm test --dry-run` to preview the commands. Run `pnpm test:all` to test every workspace package even on a clean checkout.

Before committing, run `pnpm check:static` for type checks, lint and formatting. The [pre-commit hook](../.githooks/README.md) selects tests from staged paths, including deletions, and runs them against the working tree. Review unstaged edits when staging only part of a file. Without the hook, run `pnpm test:affected --staged` after staging.

`pnpm check` runs type checks, lint, Prettier, package tests, and trading engine checks. Run `pnpm --filter @pitter/web test` for the web package alone. CI runs the video engine tests separately.

| Task | Command from the repository root |
| --- | --- |
| Start Vite | `pnpm --filter @pitter/web dev` |
| Start Expo | `pnpm --filter @pitter/mobile start` |
| Build a locally signed Apple Silicon app with a Developer ID | `pnpm --filter @pitter/desktop dist` |
| Build the Windows x64 installer with Rust and Visual Studio C++ Build Tools | `pnpm --filter @pitter/desktop dist:win` |
| Build the video engine | `node packages/video-engine/scripts/build.mjs` |
| Test the video engine | `(cd packages/video-engine && cargo test --release --locked --target-dir out/target)` |
| Check the trading engine | `pnpm check:engine` |
| Test the macOS screen app | `swift test --package-path packages/screen-mac` |

The local Mac build produces `apps/desktop/dist/mac-arm64/Pitter.app`. The Windows build produces `apps/desktop/dist/pitter-win-x64.exe`. For publication, follow the [desktop release procedure](desktop-release.md).

## Repository layout

| Path | Responsibility |
| --- | --- |
| [apps/desktop](../apps/desktop) | Electron window, server startup, remote mode, tray, and updates |
| [apps/web](../apps/web) | React and Vite UI for desktop and browser clients |
| [apps/mobile](../apps/mobile) | Native iOS and Android app built with Expo |
| [packages/app-core](../packages/app-core), [packages/recovery](../packages/recovery) | Shared client logic and UI error recovery |
| [packages/server](../packages/server), [packages/protocol](../packages/protocol) | HTTP and WebSocket services, SQLite storage, and shared API types |
| [packages/orca-client](../packages/orca-client), [packages/core-runtime](../packages/core-runtime) | Orca connector, conformance tests, and shared runtime code |
| [packages/cli](../packages/cli) | Pitter commands and agent skills |
| [packages/daemon](../packages/daemon), [packages/screen-mac](../packages/screen-mac) | Local terminal sessions, screen sharing, and the macOS capture and input helper |
| [packages/browser](../packages/browser), [packages/connections](../packages/connections), [packages/mail](../packages/mail) | Browser control, SSH, SFTP, and mail |
| [packages/video-engine](../packages/video-engine), [packages/scene](../packages/scene), [packages/game-unity](../packages/game-unity) | Video rendering, Three.js scenes, and Unity integration |
| [packages/design](../packages/design) | UI checks for layout, text, and contrast |
| [engine](../engine/ARCHITECTURE.md) | Rust workspace for the trading engine |
| [docs](README.md), [spikes](../spikes) | Guides, design records, and experiments |

Reference source checkouts in `docs/references/` stay outside version control.

## Update documentation

Link each new feature guide from the [documentation index](README.md). Link back to its section from the guide. Use the same button names as the locale files. Update both languages in the [first chat guide](../README.md#english) when the entry steps change.

For a new [design record](superpowers/specs/README.md), use a dated filename and record the title, date, status, and scope. Distinguish approved decisions from completed stages and link to verification when available. Preserve historical names in recorded commands and examples. Run `node --test docs/*.test.mjs` from the repository root after editing.

## Try the static demo

[Open the demo](https://inho-team.github.io/pitter/). The catalog in `apps/web/src/demo/scenarios.ts` supplies the desktop and mobile web examples. The preview uses the same React views as the app. Changing examples reloads the frame and discards the previous input. Use sample text only.

From the repository root, run the following commands after installing dependencies.

```sh
pnpm --filter @pitter/web build:demo
pnpm --filter @pitter/web check:demo
pnpm --filter @pitter/web serve:demo
```

Open `http://127.0.0.1:4178/pitter/`. With Playwright Chromium installed, run the catalog tests in another terminal.

```sh
PITTER_DEMO_URL=http://127.0.0.1:4178/pitter/ pnpm --filter @pitter/web exec playwright test --config e2e/demo.config.ts
```

GitHub Pages publishes only `apps/web/dist-demo` from main. Both documents block connections using a content security policy in HTML. The shell embeds the same-origin preview. The demo startup code rejects external framing because the HTML policy cannot enforce frame ancestors. A native mobile preview would require separate work. Expo web would provide interaction but require adapting native components, while a screenshot tour would capture native appearance without supporting live interaction.
