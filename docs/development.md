# Build and check Pitter

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Read the [contribution guide](contributing.md) before preparing an external patch. To install a published app, use the [desktop installers](../README.md#다운로드와-설치).

## Prepare the tools

- Install Node.js 24 or later and pnpm 10.32.1 as specified in [package.json](../package.json). [CI](../.github/workflows/ci.yml) uses Node.js 26.
- Use macOS for the full check. Windows x64 supports the desktop build and [platform checks](desktop-release.md#verify-the-windows-hosting-transition).
- Install Rust with rustup. The [trading engine](../engine/rust-toolchain.toml) and [video engine](../packages/video-engine/rust-toolchain.toml) pin their toolchains and components.
- For video tests, install FFmpeg. On macOS, run `brew install ffmpeg`.

## Build the web and desktop apps

```sh
git clone https://github.com/inho-team/pitter.git
cd pitter
pnpm install --frozen-lockfile
pnpm build
```

To test the local desktop build, run `pnpm --filter @pitter/desktop exec electron .`. For a [first chat](../README.md#start-your-first-chat), sign in to your agent and choose a project folder.

### Optional environment variables

- Set `PITTER_TOOL_CACHE` to a dedicated writable folder to keep CLI tool files outside the default `~/.pitter/tools` directory. The CLI stores each tool under its content hash. It replaces that subfolder if files are missing, changed or added. Keep your own files elsewhere.
- The desktop app supports Google Drive sign-in only on macOS. Use the installed app with encrypted storage available. Set `PITTER_GOOGLE_DRIVE_CLIENT_FILE` to the path of a Google desktop OAuth client JSON file to skip the file picker. If you leave it unset, Pitter asks you to choose a file. [Calendar](google-calendar.md#credentials-on-each-computer) uses `PITTER_GOOGLE_CLIENT_FILE` separately. Keep both files outside the repository.

## Run checks

Install the Chromium headless shell before the desktop tests. Before a desktop test file opens a window, it waits until no other checkout on the same computer runs such a file.

```sh
pnpm --filter @pitter/desktop exec playwright install chromium-headless-shell
pnpm test
```

`pnpm test` (also `pnpm test:affected`) selects packages from staged, unstaged and untracked files. It includes dependent packages and the desktop build for web source changes. Shared configuration and unknown paths trigger all workspace tests. Use `pnpm test --dry-run` to preview the commands. Run `pnpm test:all` to test every workspace package even on a clean checkout.

Before committing, run `pnpm check:static` for type checks, lint and formatting. The [pre-commit hook](../.githooks/README.md) selects tests from staged paths, including deletions, and runs them against the working tree. Review unstaged edits when staging only part of a file. Without the hook, run `pnpm test:affected --staged` after staging.

The hook leaves out desktop tests that open a window and runs the rest with `pnpm --filter @pitter/desktop test:quick`. After changing a window test or the code behind it, run that file yourself, for example `pnpm --filter @pitter/desktop exec vitest run test/quit.test.ts` after `pnpm --filter @pitter/web build` and `pnpm --filter @pitter/desktop build`. CI runs the whole desktop suite on [pull requests that affect it](ci.md#when-each-job-runs).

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
| [packages/app-core](../packages/app-core) | Shared client logic |
| [packages/recovery](../packages/recovery) | Redaction and report formatting for clients, the server and QA, plus UI error boundaries. Keep React type-only and add no runtime dependencies. |
| [packages/server](../packages/server), [packages/protocol](../packages/protocol) | HTTP and WebSocket services, SQLite storage, and shared API types |
| [packages/core-runtime](../packages/core-runtime) | Shared runtime utilities and historical attribution |
| [packages/cli](../packages/cli) | Pitter commands and agent skills |
| [packages/daemon](../packages/daemon), [packages/screen-mac](../packages/screen-mac) | Local terminal sessions, screen sharing, and the macOS capture and input helper |
| [packages/control-windows](../packages/control-windows) | Windows screen capture, input, and accessibility tree inspection |
| [packages/browser](../packages/browser), [packages/connections](../packages/connections), [packages/mail](../packages/mail) | Browser control, SSH, SFTP, and mail |
| [packages/video-engine](../packages/video-engine), [packages/scene](../packages/scene), [packages/game-unity](../packages/game-unity) | Video rendering, Three.js scenes, and Unity integration |
| [packages/design](../packages/design) | UI checks for layout, text, and contrast |
| [packages/qa-engine](../packages/qa-engine) | [Automated screen checks](qa-engine.md) and the evidence bundles they write |
| [engine](../engine/ARCHITECTURE.md) | Rust workspace for the trading engine |
| [scripts](../scripts) | Build, test, and release scripts |
| [docs](README.md), [spikes](../spikes) | Guides, design records, and experiments |

Reference source checkouts in `docs/references/` stay outside version control.

### Packages and server folders with the same name

| Name | Shared package | Server folder |
| --- | --- | --- |
| connections | `packages/connections` implements SSH, SFTP, Drive and remote path operations. | `packages/server/src/connections` stores connections, manages sessions and transfers, and serves database and file routes. |
| browser | `packages/browser` inspects and operates pages through CDP. | `packages/server/src/browser` owns browser sessions, profiles, imports, history and routes. |
| cli | `packages/cli` parses commands and ships agent skills. | `packages/server/src/cli` validates requests, enforces access and serves CLI routes. |
| design | `packages/design` evaluates layout, text and contrast. | `packages/server/src/design` collects page data and serves design checks. |
| mail | `packages/mail` parses messages and cleans HTML. | `packages/server/src/mail` manages accounts, sync, local storage and routes. |

Register new pairs in [the module guard](../scripts/lint-module-names.mjs) and describe both roles here. Server folders must use their package's declared exports. Packages must not import the server. The CLI installer and its test still share the server's connection file writer. Remove each exception when its import goes away.

## Update documentation

Link each new feature guide from the [documentation index](README.md). Link back to its section from the guide. Use the same button names as the locale files. Update both languages in the [first chat guide](../README.md#english) when the entry steps change.

For a new [design record](superpowers/specs/README.md), use a dated filename and record the title, date, status, and scope. Distinguish approved decisions from completed stages and link to verification when available. Preserve historical names in recorded commands and examples. Run `node --test docs/*.test.mjs` from the repository root after editing.

The project rules live in [AGENTS.md](../AGENTS.md), and Claude Code reads them through [CLAUDE.md](../CLAUDE.md). Shared repo skills live in `.agents/skills/<name>/SKILL.md`; `.claude/skills/<name>/SKILL.md` is a generated mirror. Edit the canonical file, run `node scripts/lint-agent-skills.mjs --write`, and run `pnpm lint` (which checks the skills and mirrors) after editing rules or skills.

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
