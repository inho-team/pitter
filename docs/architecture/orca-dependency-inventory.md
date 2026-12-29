# Orca dependency inventory

[Documentation](../README.md) · [Implementation references](../README.md#implementation-references)

[Issue 407](https://github.com/inho-team/pitter/issues/407) started at `7ea71367a`. The tables use tree `690b58ef9c7b59c1e79e3ceafe75e7496e2b39c2` after the [404](https://github.com/inho-team/pitter/issues/404) stages 2–4 extractions and before migration. Numbers refer to that revision, including the pre-formatting bundle declarations. They are **migration classifications**, not a claim that the replacement is complete.

| Class | Stage | Destination |
| --- | --- | --- |
| A | 1 | Pitter owns the common model or computation. Keep compatibility checks and attribution for existing ports. |
| B | 2 | The domain owner exposes a narrow adapter for Orca RPC, formats or transport. Reject unknown responses explicitly. |
| C | 3 | Remove redundant setup or stale references once the replacement is verified. Keep the feature. |

## Exit criteria at bf4e24d49

Use the [exit plan](../superpowers/plans/2026-12-29-pitter-orca-exit.md) for landing order. The earlier baseline below records the extraction history. Match each field in the server adapter table by name. The fixture and acceptance check in each row apply to every field in that group. A replacement must pass the same check on a machine without Orca. Record unsupported cases before removing any behavior.

| Owner and field group | Destination | Fixture and observable result |
| --- | --- | --- |
| Transport, local identity | E02 | Start an empty server profile twice. One local ID survives both starts without a code. Keep a saved legacy ID separate even when names match. |
| Transport, pairing and lifecycle | E10 | Pair two test computers. Reconnect without replaying input. Revoke access and reject the saved peer. Keep privileged grants separate. |
| Terminals, lifecycle and streams | E03, E10 | Use a shell that prints a numbered UTF-8 marker. Replay scrollback, change the title, close it, and check the exit status. Repeat remotely. |
| Terminals, agent launch and attachments | E08 | Launch a terminal provider with a quoted filename and initial prompt. Read the file once and preserve the working folder. |
| Terminals, size negotiation | E10 | Use phone.conformance.test.ts as the reference. Fit to 40 columns, send input, restore desktop size, and retain the session. |
| Repositories, projects and trees, worktree operations, Git, review and files | E07 | Use a dirty checkout, a second branch, and a plain folder. Compare status, diff, reviews, search results, and file bytes. Refuse removal of a busy checkout. |
| Agents, creation and subscriptions, messages, permissions and media | E08 | Use agent.conformance.test.ts and a fixture attachment. Check two replies in order, queue edits, model selection, tool denial, cancellation, and resume after restart. |
| Agents, notification transcript tail | E06, E08 | Disconnect mid-turn. Reconcile event IDs and import history without duplicate notifications. |
| Settings, tools and preferences, usage, host status, voice | E11 | Save scoped preferences, reopen the project, and check effective values. Compare provider quota, ports, and transcription with fixed responses. |
| Control, privileged connection | E11 | Deny control on a paired computer. Confirm input fails until separately granted and stops after revocation. |
| Devices, tunnels, emulator, ADB and scrcpy | E11 | Mirror a test emulator, send input, close the tunnel, and verify no further frames or commands arrive. |
| CLI and automation callers | E09 | Submit the same ticket twice through the installed CLI and a workflow. Check one task and one reply in the selected conversation. |
| Web and mobile bundles, composer, visual frames, icons and terminal ports | E04 | Render the same partial transcript and edit an attachment on both clients. Compare content and keyboard behavior. Audit apps/web/NOTICE.md and packages/core-runtime/NOTICE.md. |
| Desktop browser and extension imports | E05 | Install a test extension in one browser profile. Check popup behavior and isolation after restart. |
| Daemon packaging and status parsing | E03 | Compare the signed Windows installation and the Mac installation. Inspect the executable that owns the terminal and verify status changes. |
| Source resolver, cached bundles, CI, mobile updates, installer inputs and CLI skills | E13 | Start from an empty cache with upstream access blocked. Inspect the lockfile, subprocesses, downloads, generated bundles, unpacked installers, and installed command examples. Keep provenance notices. |

### Data ownership

Pitter stores host IDs and connection records in SQLite. The connection record can contain credentials. Never export it. Pitter also owns its saved settings, tickets, and links between records. A host ID alone cannot reconstruct a remote project. Read paths, branch state, live sessions, history, and media on the owning computer while it is reachable. Treat missing pages or attachment bytes as incomplete exports. E06 records those gaps. E12 compares the staged import to the export and requires a new grant for remote commands.

### Review a dependency change

The existing CI boundary job compares the checkout to [the reviewed counts](../../scripts/orca-boundary.json). Each entry records a file, a reference kind, a literal, and its occurrence count. Inspect every changed entry. Remove counts with the callers they describe. Do not approve an increase by regenerating the file without reviewing its cause.

This check scans Git files and nonignored additions. It skips generated pages and prose outside CLI stubs. It can recognize renamed binaries with known internal markers. It cannot prove the origin of stripped binaries, detect every computed import, or distinguish a comment from a call. Review package contents and runtime traces separately in E13.

### Reproduce the baseline

Run the following checks in a clean checkout with a frozen install. Use an isolated profile for each mode. Keep device names, credentials, and transcript content out of reports.

- Run `node --test scripts/orca-boundary.test.mjs` for the build and import checks.
- In packages/server, run `pnpm exec vitest run test/{orca-disabled,ssh-terminals,ws-phone,phone-fit,local-pairing,terminal-chat,terminals,approval-phone}.test.ts`. The SSH tests use a loopback fixture. The disabled-mode test reconnects a simulated daemon and rejects an unknown folder.
- With a paired test host, list repositories, worktrees, agents, open chats, and terminals. Run the phone and chat scenarios only in a disposable test repository. Keep the pairing data in the development profile.
- With `PITTER_ORCA=off`, start a fresh server twice. At this revision the host list stays empty and adding the local computer fails both times. Existing daemon sessions and SSH have separate paths. A successful boot alone does not prove local execution.

## Running and building

Use `PITTER_ORCA=off` before launch or `startPitterServer({ ...options, orcaEnabled: false })`. An explicit option takes precedence. With no configuration the server still starts without a paired device and retains automatic reconnect for existing installations. Disabling connections keeps stored device identities, blocks new pairings, suspends control connections and exposes daemon sessions by folder. Opening another shell in such a folder requires a matching session on the same daemon. An empty daemon has no discoverable folder. SSH connections have their own host keys and credentials.

Run `pnpm install --frozen-lockfile` and `pnpm build` to build the web and desktop bundles. The first build, typecheck or adapter test needs the [pinned MIT archive](https://codeload.github.com/stablyai/orca/tar.gz/2bff2a6317e7cfbd7edc011fe96d4649975b696e) or an absolute local path in `PITTER_ORCA_ARCHIVE`. The resolver checks SHA-256 before extraction and publishes a complete, ignored cache under `node_modules/.cache/pitter`. Treat that cache like installed dependencies. The build does not need an Orca app or Git checkout. It still uses upstream code, including browser utilities, extensions and the native host. Keep the [client](../../packages/orca-client/NOTICE.md), [common runtime](../../packages/core-runtime/NOTICE.md) and [daemon](../../packages/daemon/NOTICE.md) notices and the Apache-2.0 scrcpy asset together with their respective artifacts.

## Extraction sequence

1. Of 91 baseline client modules, eight had no vendor bundle dependency. Keep provider-specific failure parsing in `usage-failure` inside the client. Move `agent-files`, `agent-permissions`, `visibility-options` and `adb` into `@pitter/core-runtime`. Extract shared errors from `errors`, generic validation from `expect-shape` and comparison from `version`. Keep RPC errors, status schemas and the supported versions in the adapter.
2. Move stream types, the AVCC reader and answer splitting there as well. This reduces the transitive bundle-dependent source files from 83 of 91 to 81 of 85, counting type edges. Inject visual syntax and limits. The client retains the visual grammar, frame parser and the raw response validators, including the worktree sweep response formerly parsed in the server.
3. Consumers use the per-target `orca/` adapters listed below. The public contracts continue to use vendor types where an independent model has not yet been implemented. The browser subpaths remain separate to avoid pulling Node code into the browser. Keep conformance helpers isolated from the production server.
4. Run `node --test scripts/orca-boundary.test.mjs` for import and checkout rules. Run the client tests, server disabled-mode, daemon and SSH tests, and browser and mobile visual tests. Release qualification additionally needs the full check, authorized live conformance and packaging on both desktop platforms. A successful source build alone does not establish those results.

## Executable references

For tracked TypeScript sources, count quoted package and relative paths after TypeScript ESNext transpilation with comments removed and JSX preserved. This includes mocks and Vitest setup paths and omits type-only imports. Counts measure direct references, not the number of bundled dependencies.

| Reference | Baseline lines / files | Baseline emitted references / files | Migrated lines / files | Migrated emitted references / files |
| --- | --- | --- | --- | --- |
| `@pitter/orca-client` and subpaths | 135 / 131 | 94 / 93 | 11 / 10 | 10 / 10 |
| Relative client source, conformance and test paths | 41 / 16 | 41 / 16 | 14 / 11 | 14 / 11 |

The 14 remaining relative references comprise nine workspace adapter files and five lines in two historical probes under `spikes/`. The probes and their old checkout scripts are outside the workspace build. The server, web and mobile manifests retain their adapter dependencies. The web dev and build scripts and mobile CI prepare the browser bundle. The server Vitest configuration loads its setup through `scripts/orca/global-setup.ts`.

## Package-name references

The 131 files (109 server, 16 web, five mobile and one client) include 135 matching lines. Comments, re-exports, type queries and test mocks count too. The owner is the package and subsystem. Tests use the corresponding adapter or shared model.

| Baseline file | Lines | Class | Owner | Route |
| --- | --- | --- | --- | --- |
| `apps/mobile/scripts/fake-agents.mts` | 2 | A | mobile / scripts | `./orca/fixtures.js` |
| `apps/mobile/scripts/fake-files.mts` | 18 | A | mobile / scripts | `./orca/fixtures.js` |
| `apps/mobile/scripts/fake-git.mts` | 6 | A | mobile / scripts | `./orca/fixtures.js` |
| `apps/mobile/scripts/fake-server.mts` | 16 | A | mobile / scripts | `./orca/fixtures.js` |
| `apps/mobile/src/ui/visual.tsx` | 1 | A | mobile / ui | `../orca/visual-frame` |
| `apps/web/src/agent/VisualFrame.tsx` | 8 | A | web / agent | `../orca/visual-frame.js` |
| `apps/web/src/agent/visual-theme.ts` | 1 | A | web / agent | `../orca/visual-frame.js` |
| `apps/web/src/api/mock-mcp.ts` | 1 | A | web / api | `../orca/mcp-catalog.js` |
| `apps/web/src/settings/McpCatalogPanel.tsx` | 9 | A | web / settings | `../orca/mcp-catalog.js` |
| `apps/web/src/settings/MicrophoneTest.tsx` | 1 | A | web / settings | `../orca/dictation.js` |
| `apps/web/src/settings/PluginCatalogBrowser.tsx` | 2 | B | web / settings | `../orca/plugin-catalog.js` |
| `apps/web/src/settings/SettingsNav.tsx` | 3 | A | web / settings | `../orca/mcp-catalog.js` |
| `apps/web/src/settings/bindings.ts` | 1 | A | web / settings | `../orca/agent-names.js` |
| `apps/web/src/settings/plugin-catalog.ts` | 1 | B | web / settings | `../orca/plugin-catalog.js` |
| `apps/web/src/settings/plugin-suggestions.ts` | 1 | B | web / settings | `../orca/plugin-catalog.js` |
| `apps/web/src/settings/shortcut-file.ts` | 1 | A | web / settings | `../orca/agent-names.js` |
| `apps/web/src/settings/tool-labels.ts` | 2 | A | web / settings | `../orca/mcp-catalog.js` |
| `apps/web/src/voice/ModelBrowser.tsx` | 2 | A | web / voice | `../orca/dictation.js` |
| `apps/web/src/voice/dictation.ts` | 1 | A | web / voice | `../orca/dictation.js` |
| `apps/web/src/voice/vocabulary.ts` | 2 | A | web / voice | `../orca/dictation.js` |
| `apps/web/test/plugin-suggestions.test.ts` | 1 | B | web / test | `../src/orca/plugin-catalog.js` |
| `packages/orca-client/src/visual-frame.ts` | 1 | C | orca-client / src | `comment / test setup` |
| `packages/server/src/agents/agent-files.ts` | 12 | B | server / agents | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/agents/agent-relay.ts` | 17 | B | server / agents | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/agents/agent-status.ts` | 2 | B | server / agents | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/agents/relay-entry.ts` | 1 | B | server / agents | `../orca/client.js` |
| `packages/server/src/agents/send-receipts.ts` | 2 | A | server / agents | `@pitter/core-runtime/errors` |
| `packages/server/src/agents/usage-recovery.ts` | 3 | B | server / agents | `../orca/client.js` |
| `packages/server/src/agents/visual-routes.ts` | 1 | A | server / agents | `../orca/visual-frame.js` |
| `packages/server/src/app/agent-read.ts` | 7 | B | server / app | `../orca/client.js` |
| `packages/server/src/app/agent-ws.ts` | 12 | A | server / app | `../orca/orca-deps.js`, `@pitter/core-runtime/agent-permissions` |
| `packages/server/src/app/cli-sweep.ts` | 2 | B | server / app | `../orca/client.js` |
| `packages/server/src/app/model-usage.ts` | 2 | B | server / app | `../orca/client.js` |
| `packages/server/src/app/past-sessions.ts` | 8 | B | server / app | `../orca/client.js` |
| `packages/server/src/browser/browser-docs.ts` | 2 | A | server / browser | `../orca/client.js` |
| `packages/server/src/browser/browser-route.ts` | 5 | B | server / browser | `../orca/client.js` |
| `packages/server/src/browser/browser-sessions.ts` | 2 | B | server / browser | `../orca/client.js` |
| `packages/server/src/callers/cli-lookup.ts` | 3 | B | server / callers | `../orca/client.js` |
| `packages/server/src/callers/cli-messages.ts` | 1 | B | server / callers | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/channels/bot-turn.ts` | 1 | A | server / channels | `../orca/client.js` |
| `packages/server/src/channels/workflow-session.ts` | 2 | B | server / channels | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/cli/cli-terminal-wait.ts` | 4 | A | server / cli | `@pitter/core-runtime/terminal-stream` |
| `packages/server/src/cli/cli-terminals.ts` | 3 | B | server / cli | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/computer/computer-control.ts` | 10 | B | server / computer | `../orca/client.js` |
| `packages/server/src/computer/computer-errors.ts` | 1 | B | server / computer | `../orca/client.js` |
| `packages/server/src/computer/computer-links.ts` | 2 | B | server / computer | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/computer/computer-permissions.ts` | 4 | B | server / computer | `../orca/client.js` |
| `packages/server/src/computer/computer-target.ts` | 10 | B | server / computer | `../orca/client.js` |
| `packages/server/src/devices/device-android.ts` | 1 | B | server / devices | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/devices/device-errors.ts` | 1 | B | server / devices | `../orca/client.js` |
| `packages/server/src/devices/device-ios.ts` | 7 | B | server / devices | `../orca/client.js` |
| `packages/server/src/devices/device-list.ts` | 1 | B | server / devices | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/devices/device-session.ts` | 1 | B | server / devices | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/devices/device-tunnels.ts` | 1 | B | server / devices | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/devices/device-video.ts` | 2 | A | server / devices | `../orca/client.js` |
| `packages/server/src/devices/devices.ts` | 2 | B | server / devices | `../orca/client.js` |
| `packages/server/src/devices/logs.ts` | 4 | A | server / devices | `../orca/client.js` |
| `packages/server/src/git/checkpoint-hosts.ts` | 3 | B | server / git | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/git/discard.ts` | 1 | B | server / git | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/git/file-routes.ts` | 1 | B | server / git | `../orca/client.js` |
| `packages/server/src/git/git-contents.ts` | 2 | B | server / git | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/git/git-routes.ts` | 1 | B | server / git | `../orca/client.js` |
| `packages/server/src/git/reviews.ts` | 1 | B | server / git | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/git/worktree-routes.ts` | 10 | B | server / git | `../orca/client.js` |
| `packages/server/src/hosts/daemon-connection.ts` | 4 | A | server / hosts | `@pitter/core-runtime/terminal-stream` |
| `packages/server/src/hosts/daemon-routes.ts` | 1 | B | server / hosts | `../orca/client.js` |
| `packages/server/src/hosts/engine-router.ts` | 1 | A | server / hosts | `@pitter/core-runtime/agent-permissions` |
| `packages/server/src/hosts/hosts-service.ts` | 5, 9 | B | server / hosts | `../orca/adapter.js`, `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/hosts/machine-routes.ts` | 1 | B | server / hosts | `../orca/client.js` |
| `packages/server/src/index.ts` | 44 | A | server / src | `./orca/client.js`, `./orca/orca-deps.js` |
| `packages/server/src/kibitzer/judge.ts` | 2 | B | server / kibitzer | `../orca/client.js` |
| `packages/server/src/orca/orca-deps.ts` | 3, 4 | B | server / orca | `adapter composition` |
| `packages/server/src/shared/errors.ts` | 1 | B | server / shared | `@pitter/core-runtime/errors` |
| `packages/server/src/shared/http.ts` | 12 | B | server / shared | `@pitter/core-runtime/errors` |
| `packages/server/src/tasks/chat-halt.ts` | 2 | A | server / tasks | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/tasks/cli-sessions.ts` | 2 | A | server / tasks | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/tasks/cli-tasks.ts` | 19 | B | server / tasks | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/tasks/task-terminal.ts` | 1 | B | server / tasks | `../orca/client.js` |
| `packages/server/src/tasks/task-text.ts` | 2 | A | server / tasks | `../orca/client.js` |
| `packages/server/src/tasks/task-watch.ts` | 3 | B | server / tasks | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/terminals/terminal-chat.ts` | 9 | B | server / terminals | `../orca/client.js` |
| `packages/server/src/terminals/terminal-files.ts` | 1 | A | server / terminals | `../orca/client.js` |
| `packages/server/src/terminals/terminal-images.ts` | 2 | B | server / terminals | `../orca/client.js` |
| `packages/server/src/terminals/terminal-live.ts` | 3 | B | server / terminals | `../orca/client.js` |
| `packages/server/src/terminals/terminal-relay.ts` | 2 | B | server / terminals | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/terminals/terminals.ts` | 3 | B | server / terminals | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/src/workflows/dag-evidence.ts` | 2 | B | server / workflows | `../orca/client.js`, `../orca/orca-deps.js` |
| `packages/server/test/agent-relay.test.ts` | 3 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/browser-docs.test.ts` | 1 | A | server / test | `../src/orca/client.js` |
| `packages/server/test/browser-route.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/browser-sessions.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/channel-workers.test.ts` | 6 | A | server / test | `../src/orca/client.js` |
| `packages/server/test/cli-fixture.ts` | 4 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/cli-lookup.test.ts` | 4 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/cli-messages.test.ts` | 4 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/cli-sessions.test.ts` | 4 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/cli-task-lifecycle.test.ts` | 2 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/cli-tasks-fixture.ts` | 1 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/cli-tasks.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/cli-terminals.test.ts` | 10 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/computer-control.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/computer-fixture.ts` | 1 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/computer-links.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/device-fakes.ts` | 13 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/device-ws.test.ts` | 5 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/devices-android.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/devices-ios.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/devices.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/external-assistant-contract.ts` | 3 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/fake-orca.ts` | 2 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/test/file-routes.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/git-routes.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/http.test.ts` | 1 | A | server / test | `@pitter/core-runtime/errors` |
| `packages/server/test/logs.test.ts` | 4 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/past-sessions.test.ts` | 3 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/pull-request.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/reply-route.test.ts` | 2 | A | server / test | `@pitter/core-runtime/errors` |
| `packages/server/test/review-routes.test.ts` | 4 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/send-receipts.test.ts` | 4 | A | server / test | `@pitter/core-runtime/errors` |
| `packages/server/test/task-text.test.ts` | 1 | A | server / test | `../src/orca/client.js` |
| `packages/server/test/task-watch-fixture.ts` | 5 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/task-watch-stop.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/task-watch.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/terminal-chat.test.ts` | 11 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/terminal-images.test.ts` | 2, 6, 7 | A | server / test | `../src/orca/client.js` |
| `packages/server/test/terminal-live.test.ts` | 5 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/visual-routes.test.ts` | 1 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/worktree-routes.test.ts` | 5 | B | server / test | `../src/orca/client.js` |
| `packages/server/test/ws-agent.test.ts` | 3 | A | server / test | `../src/orca/orca-deps.js`, `@pitter/core-runtime/errors` |
| `packages/server/test/ws-phone.test.ts` | 3 | B | server / test | `../src/orca/client.js`, `../src/orca/orca-deps.js` |
| `packages/server/vitest.config.ts` | 4 | C | server / vitest.config.ts | `./scripts/orca/global-setup.ts` |

### Relative references

These 41 lines in 16 files bypassed the package name. Keep the real-device fixture adapters out of production bundles.

| File | Lines | Class | Owner | Destination |
| --- | --- | --- | --- | --- |
| `apps/mobile/scripts/fake-agents.mts` | 3, 4 | A | mobile / scripts | Mobile fixtures |
| `apps/mobile/scripts/fake-git.mts` | 9 | A | mobile / scripts | Mobile fixtures |
| `apps/mobile/scripts/fake-server.mts` | 20 | A | mobile / scripts | Mobile fixtures |
| `apps/web/e2e/agent-empty.spec.ts` | 3, 4, 10 | B | web | Conformance adapter |
| `apps/web/e2e/conflict.spec.ts` | 2, 3, 11 | B | web | Conformance adapter |
| `apps/web/e2e/edit.spec.ts` | 2, 3, 4 | B | web | Conformance adapter |
| `apps/web/e2e/real-server.ts` | 7, 8, 13 | B | web | Conformance adapter |
| `apps/web/e2e/review.spec.ts` | 3, 4, 5 | B | web | Conformance adapter |
| `apps/web/e2e/worktree.spec.ts` | 3, 4, 11 | B | web | Conformance adapter |
| `packages/server/scripts/bot-check.ts` | 7, 8, 9, 14 | B | server | Conformance adapter |
| `packages/server/scripts/o1-check.ts` | 7, 8, 9, 14 | B | server | Conformance adapter |
| `packages/server/scripts/session-check.ts` | 13, 14, 17 | B | server | Conformance adapter |
| `packages/server/scripts/smoke.ts` | 7, 8 | B | server | Conformance adapter |
| `packages/server/vitest.config.ts` | 6 | C | server / vitest.config.ts | Adapter setup |
| `spikes/b2-git-probe/probe.ts` | 2, 3, 4 | B | b2-git-probe | Historical probe outside workspace |
| `spikes/settings-probe/probe.ts` | 2, 3 | B | settings-probe | Historical probe outside workspace |

## Bundle entries

The 63 source lines in `orca.ts` include 59 re-exports and four private imports used by `journalActivity`. Local wrappers also appear below, as do all five browser entry points. Class A symbols backed by the MIT archive remain candidates for independent implementations.

| Entry | Line | Symbols | Class | Owner and replacement |
| --- | --- | --- | --- | --- |
| `orca.ts` | 1 | `parsePluginGitInstallInput` | A | Settings / parsing and normalization |
| `orca.ts` | 2 | `getAutomationScheduleInputError` | A | Settings / parsing and normalization |
| `orca.ts` | 4 | `sendRemoteRuntimeRequestOnSocket` | B | Transport / RPC and negotiation |
| `orca.ts` | 5 | `subscribeRemoteRuntimeTransport` | B | Transport / RPC and negotiation |
| `orca.ts` | 6 | `parsePairingCode` | B | Transport / RPC and negotiation |
| `orca.ts` | 7 | `exchangeRemotePairingTicket` | B | Transport / RPC and negotiation |
| `orca.ts` | 8 | `pairedRuntimeConnectionFromOffer` | B | Transport / RPC and negotiation |
| `orca.ts` | 9 | `PairedRuntimeConnection` | B | Transport / RPC and negotiation |
| `orca.ts` | 10 | `RuntimeRpcResponse` | B | Transport / RPC and negotiation |
| `orca.ts` | 11 | `RemoteRuntimeTransportSubscription` | B | Transport / RPC and negotiation |
| `orca.ts` | 12 | `configureRemoteRuntimeE2EEV2HostLatch` | B | Transport / RPC and negotiation |
| `orca.ts` | 17 | `decodeTerminalStreamFrame, decodeTerminalStreamText, TerminalStreamOpcode` | A | Terminals / frame decoder |
| `orca.ts` | 18 | `structuredAgentSessionCreateParams` | B | Transport / RPC and negotiation |
| `orca.ts` | 22 | `createStructuredAgentSessionOperationId, structuredAgentSessionPayloadFingerprint` | B | Transport / RPC and negotiation |
| `orca.ts` | 26 | `agentSessionSendBodyFingerprint, structuredAgentSessionMessageSendMutation` | B | Transport / RPC and negotiation |
| `orca.ts` | 27 | `typeAgentTuiCommand` | A | Agents / command and display models |
| `orca.ts` | 28 | `getAgentSlashCommands` | A | Chat / display and images |
| `orca.ts` | 29 | `recognizeAgentProcess` | A | Agents / command and display models |
| `orca.ts` | 31 | `BrowserNetworkTunnelClient` | B | Network / tunnel negotiation |
| `orca.ts` | 35 | `BROWSER_NETWORK_TUNNEL_LEGACY_FLOW_CONTROL, BROWSER_NETWORK_TUNNEL_WINDOW_V2_FLOW_CONTROL` | B | Network / tunnel negotiation |
| `orca.ts` | 36 | `pipeUpstreamToClient` | B | Network / tunnel negotiation |
| `orca.ts` | 37 | `BROWSER_NETWORK_TUNNEL_WINDOW_V2_CAPABILITY` | B | Network / tunnel negotiation |
| `orca.ts` | 38 | `NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY` | B | Transport / RPC and negotiation |
| `orca.ts` | 39 | `BrowserNetworkTunnelEvent` | B | Network / tunnel negotiation |
| `orca.ts` | 41 | `RelayFrameBuffer` | A | Devices / media and input codecs |
| `orca.ts` | 45 | `parseScrcpyVideoFrames, parseScrcpyVideoMeta` | A | Devices / media and input codecs |
| `orca.ts` | 49 | `encodeInjectKeycode, encodeInjectTouchEvent` | A | Devices / media and input codecs |
| `orca.ts` | 55 | `sendScrcpyHidKey, sendScrcpyInOrder, sendScrcpyText` | A | Devices / media and input codecs |
| `orca.ts` | 56 | `ScrcpyDeviceClipboard` | A | Devices / media and input codecs |
| `orca.ts` | 61 | `isUSKeyboardText, usKeyboardUsageForKey` | A | Devices / media and input codecs |
| `orca.ts` | 63 | `AvccFrameParser` | A | Devices / media and input codecs |
| `orca.ts` | 64 | `parseH264SpsPictureSize` | A | Devices / media and input codecs |
| `orca.ts` | 70 | `isPendingNativeChatVisualDirectiveTail, NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE, parseNativeChatVisualDirectiveLine` | A | Chat / display and images |
| `orca.ts` | 74 | `composeNativeChatVisualPage, readNativeChatVisualImages` | A | Chat / display and images |
| `orca.ts` | 78 | `extractNativeChatVisualStaticLinks, findNativeChatVisualImageRefs` | A | Chat / display and images |
| `orca.ts` | 80 | `parseComputerTreeText` | A | Control / tree parsing |
| `orca.ts` | 85 | `getDiskBaselineSignature, getWrittenContentDiskSignature` | A | Repositories / file and Git utilities |
| `orca.ts` | 87 | `searchMatchLineParts` | A | Repositories / file and Git utilities |
| `orca.ts` | 88 | `TUI_AGENT_DISPLAY_NAMES` | A | Agents / command and display models |
| `orca.ts` | 89 | `supportsTerminalAgentQuickCommand` | A | Agents / command and display models |
| `orca.ts` | 90 | `TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES` | B | Transport / RPC and negotiation |
| `orca.ts` | 91 | `agentPermissionChoices` | A | Agents / command and display models |
| `orca.ts` | 92 | `getAgentSessionOptionLaunchCatalog` | A | Agents / command and display models |
| `orca.ts` | 93 | `sourceControlActionOptions` | A | Repositories / file and Git utilities |
| `orca.ts` | 98 | `agentPickerEntryOptions, agentPickerModels, withComposedParts` | A | Agents / command and display models |
| `orca.ts` | 103 | `getTaskEligibleRepos, getInitialTaskRepoSelection, getTaskProjectPickerGroups` | A | Repositories / file and Git utilities |
| `orca.ts` | 104 | `getRepoExecutionHostId` | B | Transport / RPC and negotiation |
| `orca.ts` | 110 | `getCommitMessageAgentCapability, getCommitMessageModel, listCommitMessageAgentIds, isNamingOnlyTextAgent` | A | Repositories / file and Git utilities |
| `orca.ts` | 111 | `saveSourceControlAiActionModelChoice` | A | Repositories / file and Git utilities |
| `orca.ts` | 112 | `getRepoCommitMessageModelDiscoveryHostKey` | A | Repositories / file and Git utilities |
| `orca.ts` | 113 | `normalizeCustomWorktreeVisibilitySources` | A | Repositories / file and Git utilities |
| `orca.ts` | 114 | `sanitizeRepoIcon` | A | Repositories / file and Git utilities |
| `orca.ts` | 116 | `itemBlocks` | B | Sessions / journal conversion |
| `orca.ts` | 117 | `buildEditSummaries` | B | Sessions / journal conversion |
| `orca.ts` | 118 | `companionDiffCallId` | B | Sessions / journal conversion |
| `orca.ts` | 119 | `nativeChatTurnOpenedPullRequests` | B | Sessions / journal conversion |
| `orca.ts` | 122 | `journalActivity` | B | Sessions / journal conversion |
| `orca.ts` | 148 | `resolveNewChatPermissionForSettings` | A | Agents / command and display models |
| `orca.ts` | 149 | `PERMISSION_CHOICE_AGENTS` | A | Agents / command and display models |
| `orca.ts` | 150 | `AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY` | B | Transport / RPC and negotiation |
| `orca.ts` | 151 | `stripSentImagePromptMarkers` | A | Chat / display and images |
| `orca.ts` | 152 | `agentImagePastePath` | A | Chat / display and images |
| `orca.ts` | 153 | `agentImagePasteWrites` | A | Chat / display and images |
| `orca.ts` | 154 | `buildNativeChatImagePasteBytes` | A | Chat / display and images |
| `agent-names.orca.ts` | 1 | `parseKeybinding` | A | Settings / parsing and normalization |
| `agent-names.orca.ts` | 2 | `TUI_AGENT_DISPLAY_NAMES` | A | Agents / command and display models |
| `dictation.orca.ts` | 1 | `encodeMonoWav` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 6 | `createDictationMeterAnalyzerState, analyzeDictationAudioChunk, DICTATION_METER_WINDOW_MS` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 7 | `watchDictationSilence` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 8 | `createDictationTextPipeline` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 9 | `SPEECH_MODEL_CATALOG` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 10 | `speechModelQuality` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 11 | `DICTATION_LANGUAGES` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 13 | `comparisonLanguages` | A | Voice / processing and model metadata |
| `dictation.orca.ts` | 14 | `compareSpeechModel` | A | Voice / processing and model metadata |
| `mcp-catalog.orca.ts` | 5 | `MCP_SERVER_CATALOG, MCP_SERVER_CATALOG_CATEGORIES` | A | Settings / MCP catalog and URLs |
| `mcp-catalog.orca.ts` | 10 | `botMcpAppHost, botMcpAppUrl, botMcpAppUrlPlace` | A | Settings / MCP catalog and URLs |
| `plugin-catalog.orca.ts` | 1 | `pluginCatalogSchema` | B | Plugins / listing and revocation checks |
| `plugin-catalog.orca.ts` | 5 | `pluginMarketplaceSchema, isMarketplaceListingSupported` | B | Plugins / listing and revocation checks |
| `plugin-catalog.orca.ts` | 8 | `readListings` | B | Plugins / listing and revocation checks |
| `plugin-catalog.orca.ts` | 35 | `pluginKillListSchema, isPluginKillListTooFarInFuture` | B | Plugins / listing and revocation checks |
| `plugin-catalog.orca.ts` | 39 | `fileTypeOfPath, normalizePluginFileTypeSuggestionSettings` | A | Settings / plugin file types |
| `plugin-catalog.orca.ts` | 41 | `blockedKeys` | B | Plugins / listing and revocation checks |
| `visual-frame.orca.ts` | 8 | `buildNativeChatVisualDocument, nativeChatVisualThemeMessage, newNativeChatVisualChannel, readNativeChatVisualFrameMessage` | A | Web and mobile / isolated frames |
| `visual-frame.orca.ts` | 9 | `createNativeChatVisualHeightGovernor` | A | Web and mobile / isolated frames |

## Server adapter

All 86 baseline fields of `packages/server/src/orca/orca-deps.ts` follow. The new disabled flag is local configuration. Raw responses stay in the client.

| Line | Field | Class | Owner and replacement |
| --- | --- | --- | --- |
| 17 | `setOrcaClientHome` | B | Transport / pairing and lifecycle |
| 18 | `pairFromCode` | B | Transport / pairing and lifecycle |
| 19 | `localPairingCode` | B | Transport / pairing and lifecycle |
| 20 | `localControlPairing` | B | Transport / pairing and lifecycle |
| 21 | `revokeLocalPairing` | B | Transport / pairing and lifecycle |
| 22 | `hostConnection` | B | Transport / pairing and lifecycle |
| 23 | `assistantWorktree` | B | Repositories / projects and trees |
| 24 | `botFolder` | B | Repositories / projects and trees |
| 25 | `listRepos` | B | Repositories / projects and trees |
| 26 | `listProjectGroups` | B | Repositories / projects and trees |
| 27 | `listWorktrees` | B | Repositories / projects and trees |
| 28 | `listTerminals` | B | Terminals / lifecycle and streams |
| 29 | `startTerminalAgent` | B | Terminals / lifecycle and streams |
| 30 | `launchTerminalAgent` | B | Terminals / lifecycle and streams |
| 31 | `createTerminal` | B | Terminals / lifecycle and streams |
| 32 | `quickCommands` | B | Terminals / lifecycle and streams |
| 33 | `changeTerminalBuffer` | B | Terminals / lifecycle and streams |
| 34 | `setPaneTitle` | B | Terminals / lifecycle and streams |
| 35 | `createTerminalAt` | B | Terminals / lifecycle and streams |
| 36 | `closeTerminal` | B | Terminals / lifecycle and streams |
| 37 | `sendInput` | B | Terminals / lifecycle and streams |
| 38 | `listTerminalsPage` | B | Terminals / lifecycle and streams |
| 39 | `createTerminalOnce` | B | Terminals / lifecycle and streams |
| 40 | `readTerminal` | B | Terminals / lifecycle and streams |
| 41 | `sendToTerminal` | B | Terminals / lifecycle and streams |
| 42 | `terminalOccupant` | B | Terminals / lifecycle and streams |
| 43 | `closeTerminalChecked` | B | Terminals / lifecycle and streams |
| 44 | `updateViewport` | B | Terminals / lifecycle and streams |
| 45 | `openTerminalStream` | B | Terminals / lifecycle and streams |
| 46 | `listAgents` | B | Agents / creation and subscriptions |
| 47 | `agentPlaces` | B | Agents / creation and subscriptions |
| 48 | `agentRoot` | B | Agents / creation and subscriptions |
| 49 | `listOpenAgents` | B | Agents / creation and subscriptions |
| 50 | `subscribeAgentStatus` | B | Agents / creation and subscriptions |
| 51 | `openAgentStream` | B | Agents / creation and subscriptions |
| 52 | `createAgentSession` | B | Agents / creation and subscriptions |
| 53 | `createEmptyAgentSession` | B | Agents / creation and subscriptions |
| 54 | `createWorktree` | B | Repositories / worktree operations |
| 55 | `pinWorktree` | B | Repositories / worktree operations |
| 56 | `removeWorktree` | B | Repositories / worktree operations |
| 57 | `mergedWorktrees` | B | Repositories / worktree operations |
| 58 | `atRiskFiles` | B | Repositories / worktree operations |
| 59 | `defaultBaseRef` | B | Repositories / worktree operations |
| 60 | `searchBaseRefs` | B | Repositories / worktree operations |
| 61 | `sendToAgent` | B | Agents / messages, permissions and media |
| 62 | `waitForAgent` | B | Agents / messages, permissions and media |
| 63 | `readAgent` | B | Agents / messages, permissions and media |
| 64 | `sendAgentMessage` | B | Agents / messages, permissions and media |
| 65 | `clearAgentSession` | B | Agents / messages, permissions and media |
| 66 | `uploadAgentImage` | B | Agents / messages, permissions and media |
| 67 | `attachAgentFiles` | B | Agents / messages, permissions and media |
| 68 | `stopAgent` | B | Agents / messages, permissions and media |
| 69 | `respondApproval` | B | Agents / messages, permissions and media |
| 70 | `respondQuestion` | B | Agents / messages, permissions and media |
| 71 | `changeQueue` | B | Agents / messages, permissions and media |
| 72 | `agentOptions` | B | Agents / messages, permissions and media |
| 73 | `agentModelCatalog` | B | Agents / messages, permissions and media |
| 74 | `rememberCodexPicks` | B | Agents / messages, permissions and media |
| 75 | `setAgentOption` | B | Agents / messages, permissions and media |
| 76 | `closeAgentSession` | B | Agents / messages, permissions and media |
| 77 | `notificationTail` | B | Agents / notification transcript tail |
| 78 | `agentLoad` | B | Agents / messages, permissions and media |
| 79 | `holdAgentSession` | B | Agents / messages, permissions and media |
| 80 | `agentProviderSession` | B | Agents / messages, permissions and media |
| 81 | `readLinkPreview` | B | Agents / messages, permissions and media |
| 82 | `readAgentVisual` | B | Agents / messages, permissions and media |
| 83 | `readChatImage` | B | Agents / messages, permissions and media |
| 84 | `resizeForClient` | B | Terminals / size negotiation |
| 85 | `git` | B | Repositories / Git, review and files |
| 86 | `reviews` | B | Repositories / Git, review and files |
| 87 | `files` | B | Repositories / Git, review and files |
| 88 | `deviceTools` | B | Settings / tools and preferences |
| 89 | `quickLibrary` | B | Settings / tools and preferences |
| 90 | `cleanupRules` | B | Settings / tools and preferences |
| 91 | `launchPreferences` | B | Settings / tools and preferences |
| 92 | `projectPreferences` | B | Settings / tools and preferences |
| 93 | `hostPreferences` | B | Settings / tools and preferences |
| 94 | `terminalFiles` | B | Terminals / attachments |
| 95 | `usage` | B | Usage / account port |
| 97 | `machine` | B | Hosts / status |
| 98 | `speech` | B | Voice / dictation RPC |
| 100 | `computer` | B | Control / privileged connection |
| 102 | `openTunnel` | B | Devices / tunnel and emulator RPC |
| 103 | `emulator` | B | Devices / tunnel and emulator RPC |
| 104 | `adb` | A | Devices / injectable ADB and scrcpy |
| 105 | `startScrcpy` | A | Devices / injectable ADB and scrcpy |

## CLI, host and build dependencies

| Baseline site | Class | Stage | Owner and replacement |
| --- | --- | --- | --- |
| `localPairingCode` → `pair --address 127.0.0.1 --json` | B | 2 | Transport runs the local CLI only on demand and reports setup instructions without returning stdout. |
| `localControlPairing` → same command plus `--grant-desktop-control` | B | 2 | Control requires a separate device ID and permission. |
| `revokeLocalPairing` → `pair revoke <deviceId>` | B | 2 | Control revokes failed local grants. All three use the same adapter in `local-pairing.ts`. |
| `packages/server/scripts/o1-check.ts:108,273` | B | 2 | The live test uses the local pairing adapter and retains the ID for revocation. |
| `packages/orca-client/conformance/dev-hosts.ts:39–40` | B | 2 | Explicit developer pairing uses the CLI locally or via SSH inside the conformance adapter. |
| `packages/daemon/scripts/build-host.mjs:16`, `win-files.mjs:62` | B | 2–3 | Terminal owners use the verified native crate with Cargo.lock. Keep the signed Windows exception and ConPTY notices. Coordinate host replacement and reconnect tests with #408. |
| `packages/orca-client/scripts/bundle.mjs:13` | B | 3 | Client uses the verified archive resolver for the Node and five browser entries. |
| `scripts/audit-orca-settings.mjs:11` | B | 3 | Settings reads the same pinned schema inputs. |
| `apps/desktop/scripts/extensions.mjs:114` | B | 3 | Desktop keeps the dependency allowlist and patch counts against the same source. |
| `mobile-update.yml:68–75` | C | 3a | Mobile keeps the browser bundle step and drops checkout. |
| `ci.yml:80–87` | C | 3b | CI keeps all checks and adds the import boundary regression. |
| `ci.yml:263–270` | C | 3c | Web smoke builds its prerequisites. |
| `ci.yml:175–182` | C | 3d | Windows builds its pinned host and extensions without a reference tree. |
| `release.yml:87–91` | C | 3e | Release uses the same build resolver as development. |
