# Domain startup and failure isolation

[Documentation](README.md) · [Implementation references](README.md#implementation-references)

[Issue 603](https://github.com/inho-team/pitter/issues/603) covers the local server and its desktop integrations. [Desktop startup](../apps/desktop/src/main.ts) supplies the platform adapters. [Server startup](../packages/server/src/index.ts) creates services, registers routes, opens the listener, and resumes configured work.

| Domain | Startup and discovery | Background work and shutdown | Dependencies and permissions |
| --- | --- | --- | --- |
| [Trading](../engine/ARCHITECTURE.md) | The Rust CLI is separate. The server and desktop do not start it. | No trading timer, broker connection, or order worker starts with chat. The server asks Upbit and Binance for public prices only while a Trading screen shows their pairs or `pitter trade quote` runs. | Building the CLI requires Rust. There is no broker permission request at startup. |
| [Video](../packages/server/src/video/video.ts) | Restore jobs, mark interrupted jobs failed, trim history, and configure Studio. Status checks the engine path and tools on request and on the initial socket snapshot. | Workflows and requests enqueue renders. Shutdown cancels media work, clears the queue, and stops the running engine. | The engine and FFmpeg need local file access. Some operations also use speech, Whisper, uv, or Sculta. The [GPU worker](../packages/server/src/video/gpu-desktop.ts) requires local configuration and the CLI bundle. |
| [Unity](../apps/desktop/src/unity-agent.ts) | Create a controller and expose Studio availability. A standalone server can [bind a project](../packages/server/src/app/local-game.ts) using `PITTER_UNITY_PROJECT` and approvals. | The controller handles one operation at a time. Startup does not launch the editor. | Desktop selection and approval stay local. Check the project identity before execution. Editor actions require a compatible Unity installation. |
| [Mail](../packages/server/src/mail/mail.ts) | Register desktop routes when configured. After listening, check accounts. With accounts, open and prune the cache and start synchronization. | Each account has a reader and [retry and polling timers](../packages/server/src/mail/sync.ts). Shutdown stops readers and the cleaner and closes the cache. | Read-only inbox access uses stored credentials and a cleaning worker. Phone clients do not receive desktop mail routes or change notifications. AI subject summaries require account opt-in. |
| [Calendar](../packages/server/src/schedule/calendar.ts) | Register status and event routes. Desktop supplies [Google OAuth](../apps/desktop/src/google-auth.ts). Checking connection status does not refresh a token. | Requests and configured briefings can read events. Shutdown stops the shared [scheduler](../packages/server/src/app/schedule-ticker.ts) and aborts its requests. | Connect or disconnect on the server computer. Paired devices can view and edit events on the connected primary calendar. |
| [Scenes](../packages/server/src/scenes/scenes.ts) | Register HTTP, CLI, and socket handlers. Check for `kit.js` independently. Load saved metadata on first catalog use. | No catalog worker or timer. Screenshots open a temporary browser page on request. The server closes the shared store. | The CLI saves version files. Authenticated screens can read and delete scenes. Viewing requires the scene kit. Places require their data files. The server does not execute scene scripts. |

## Scene catalog pilot

Before the change, startup parsed every saved version. In a five-run baseline on macOS arm64 with Node 26.13.1, increasing the fixture from zero to 1,000 scenes with ten versions each raised median server initialization from 61.57 to 77.86 ms. Retained heap growth rose from 1.17 to 2.84 MiB. A malformed record also stopped startup before chat could connect.

The server now loads and validates the complete catalog on its first read or mutation. It caches only a successful load. A screen connection requests the initial list, so a desktop that opens immediately pays this cost during the first socket snapshot. Existing routes, settings, and saved files stay in place. SQLite still checks the database at startup.

If a catalog read fails, the server skips the initial scene update. An empty list would close open tabs. Other socket events continue. A Studio refresh, reconnect, or another catalog request retries the read. A persistent bad record needs repair before the list can load. Restoring a missing kit at the configured location also works on the next request.

## Repeat the measurements

Install dependencies with `pnpm install --frozen-lockfile`. For the baseline, copy the same [measurement script](../packages/server/scripts/scene-startup.ts) into a checkout of `9ba5eb4dd`. Run each command in both checkouts. Alternate which checkout runs first in successive pairs.

```sh
node --import tsx packages/server/scripts/scene-startup.ts 0
node --import tsx packages/server/scripts/scene-startup.ts 1000
```

Each invocation seeds a temporary database, starts a fresh Node process with Tailscale disabled, and uses a missing scene kit. The client reads the authenticated local scene list twice and checks the count. The script closes the server and removes the profile. It does not flush the OS file cache.

The table shows medians for seven alternating pairs with 1,000 scenes. Times are in milliseconds. Memory values are in MiB.

| Measurement | Baseline | Deferred |
| --- | ---: | ---: |
| Process start through server readiness, including imports and initial GC | 1181.64 | 958.12 |
| Server initialization alone | 62.07 | 46.98 |
| Resident memory at readiness after GC | 175.68 | 175.72 |
| Heap growth during server initialization after GC | 2.85 | 1.16 |
| First HTTP read including response decoding | 44.15 | 55.45 |
| Resident memory after first read | 182.72 | 183.61 |
| Second HTTP read | 28.07 | 30.68 |
| Server shutdown | 10.23 | 7.16 |

Initialization retained 1.69 MiB less heap. The first read took 11.30 ms longer. Resident memory at readiness barely changed. Concurrent builds affected wall times, particularly imports, so these measurements cannot establish a desktop launch speedup. They exclude Electron rendering, real devices, and external services.

## Verify failure isolation

```sh
pnpm --filter @pitter/server exec vitest run test/scenes.test.ts test/approval-phone.test.ts
```

The scene tests cover delayed reads, retries, saved versions, and restoring the kit. The phone fixture inserts an unreadable catalog entry, pairs a simulated phone, starts an assistant chat, and approves a request through the paired client. A fake agent and a local push stub keep the test offline.
