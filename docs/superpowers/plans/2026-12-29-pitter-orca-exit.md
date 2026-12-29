# Run and build Pitter without Orca

On a clean Mac or Windows x64 PC, install Pitter, choose a folder, and start a chat with an installed provider. Connect another computer and a phone through Pitter. Keep existing projects and readable history on upgrade. Build every shipped target without the Orca app, CLI, source, cache, service, packages, binaries, or copied implementations.

Land E01 first. Then branch E02, E03, E04, E05, and E06 independently from updated main. Land the remaining changes in table order when their prerequisites pass. IDs are proposed PRs. Each row owns the listed paths and their tests. Use separate commits for each provider or capability within a row. Split a row into ordered PRs if its checks can pass independently. Rebase shared manifests before merging.

| PR | Requires | File scope relative to repository root | Operator review |
| --- | --- | --- | --- |
| E01 | main | scripts/orca-boundary.test.mjs, docs/architecture/orca-dependency-inventory.md, .github/workflows/ci.yml | No |
| E02 | E01 | packages/server/src/{hosts,storage,app}, packages/protocol/src, apps/web/src device setup | Yes |
| E03 | E01 | packages/daemon/{src/host,scripts,src/program-status.ts}, packages/protocol/src/program-status.ts, apps/desktop packaging | Yes |
| E04 | E01 | packages/core-runtime, apps/{mobile,web}/src, apps/web/package.json, .github/workflows/mobile-update.yml | Yes |
| E05 | E01 | apps/desktop/{scripts/extensions.mjs,src/extensions}, packages/browser, browser code in apps/web and packages/protocol | Yes |
| E06 | E01 | packages/server/src/{storage,agents,hosts}, packages/cli export command | Yes |
| E07 | E02 | packages/server/src/{git,terminals,hosts}, packages/cli project commands, apps/web project picker | Yes |
| E08 | E04, E07 | packages/server/src/{agents,app,storage,hosts}, packages/protocol/src/agent.ts, apps/{web,mobile} chat | Yes |
| E09 | E08 | packages/server/src/{channels,tasks,teams,workflows,schedule,callers,goals}, packages/cli, installed skills | Yes |
| E10 | E02, E03, E08 | packages/{daemon,protocol}, packages/server/src/{remote,hosts,terminals}, apps/{desktop,web,mobile} connections | Yes |
| E11 | E05, E10 | packages/server/src/{browser,devices,computer,connections,hosts,app}, packages/{connections,screen-mac}, apps settings | Yes |
| E12 | E06, E09, E11 | packages/server/src/{storage,hosts,app}, packages/cli, apps/{desktop,web,mobile} upgrade flows | Yes |
| E13 | E12 | packages/{orca-client,server/src/orca}, app adapters, manifests, pnpm-lock.yaml, scripts, .github, notices, README.md, CLAUDE.md | Yes |

## Rules for every PR

- Start each PR in its own clean worktree. Check its dependency and file scope against the table. Record the main SHA, candidate SHA, fixture, OS, tool versions, commands, redacted output, and result with the PR.
- Run the changed packages' unit tests and type checks. Drive CLIs in a shell and the installed desktop app through UI automation. Use Mobile MCP on the latest iOS simulator and Android emulator builds for affected flows. Check saved state after relaunch. The operator authorized sequential merges after verification and CI pass, including interaction changes.
- Measure main first on the same machine with the same fixture. Use one warmup and 20 measured repetitions per build. Record monotonic timestamps at the actions and outcomes below. Fail if candidate p95 exceeds main p95 by more than 15%. For new flows use the named equivalent operation on main. Use local fixtures for timings so provider response time stays out of the comparison. For builds use the median of three clean runs with identical dependency caches. These are proposed limits. Missing evidence blocks the PR.
- Keep the current release usable until E12. Select one owner per session. Never retry an uncertain write through a different backend. Restrict incomplete paths to development builds. Delete each superseded caller when its replacement passes. Keep the old reader only through the export release. Do not ship a permanent backend switch.

## E01. Freeze the behavior inventory

- [ ] Check the E01 row. Start from main. Reconcile the [inventory](../../architecture/orca-dependency-inventory.md) with the current tree. Include runtime calls, imports, generated files, environment variables, installer inputs, CI, CLI skills, credentials, and [ported assets](../../../apps/web/NOTICE.md).
- [ ] Give every operation an owner, fixture, destination PR, and parity check. Separate local data from data available only on a paired computer. Require explicit approval for any dropped capability.
- [ ] Unit. Seed an extra import, an archive fetch, and a renamed binary in test fixtures. Require the check to catch each.
- [ ] Live. Run a paired baseline and a separate profile with PITTER_ORCA=off. Record chat, folder, terminal, SSH, and phone behavior. Confirm the report distinguishes missing features from reconnects.
- [ ] Perf. Time the existing boundary check and the expanded check. Fail above twice the baseline. This replaces the common limit for E01.

## E02. Give the local machine its own identity

- [ ] Check the E02 row. Let the server register its local host on first launch without a pairing code. Store its stable ID separately from old connection data. Keep process execution on the owning machine.
- [ ] Unit. Race two initializations, restart, and present an old host with the same display name. Require one local identity and no accidental merge.
- [ ] Live. Launch with an empty profile and no Orca process. Reopen twice. The same local computer appears once without a connection prompt.
- [ ] Perf. Time launch to the first usable device list against main with a saved local device.

## E03. Replace the native terminal host

Windows distribution is on hold as of 2026-12-29. Keep Windows functional tests, process cleanup checks and packaging in CI. Before publishing any Windows build, verify the signatures of the package and native modules and install it with Smart App Control enabled. This release check remains open after merge.

- [ ] Check the E03 row. Keep daemon session ownership, scrollback, and reconnect. Use a maintained PTY implementation with ConPTY on Windows and a Unix PTY on macOS. Qualify node-pty first. Replace the copied status parser. Remove the pinned host build and signed executable input.
- [ ] Unit. Exercise split UTF-8 frames, resize, exit, replay, and interrupted writes. Require ordered output with no duplicate input.
- [ ] Live. Install the signed Windows package under Smart App Control and the Mac package on a clean machine. Start a shell in a new folder, resize it, disconnect, and reconnect to the same running command. Inspect child executable paths. Block release if signing or process ownership fails.
- [ ] Perf. Time a local echo command from input to visible marker against the current terminal.

## E04. Remove client imports from chat and settings

- [ ] Check the E04 row. Replace visual frames, composer edits, attachment syntax, approvals, dictation, catalogs, terminal controls, palettes, and copied icons using Pitter requirements and independently sourced assets. Check [core provenance](../../../packages/core-runtime/NOTICE.md). Remove client bundle preparation from web and mobile once their final imports disappear.
- [ ] Unit. Replay sanitized fixtures for partial frames, Korean text, paste, file quotes, and unsupported permissions. Reject malformed frames.
- [ ] Live. Compose a reply with an attachment on desktop. Read the same response on both mobile platforms. Verify tool details, terminal search, and saved settings after restart.
- [ ] Perf. Time opening a fixed 500-message conversation to the first interactive message.

## E05. Build browser extensions independently

- [ ] Check the E05 row. Replace the archive-based extension build and shims with Electron session APIs and Pitter-owned extension handling. Cover profile selection, cookies, notes, popups, and request permissions.
- [ ] Unit. Deny access across profiles and reject a blocked permission. Verify extension unload.
- [ ] Live. Load a local fixture extension, open its popup, annotate a page, restart, and disable it. Verify the second profile never receives its cookies.
- [ ] Perf. Time browser open to the first rendered local fixture page with the extension enabled.

## E06. Export existing records before removing access

- [ ] Check the E06 row. Ship an optional export in the last compatible release. Read Pitter storage and authorized connected sources. Write a private, versioned archive with source IDs, project paths, branches, provider session IDs, transcripts, attachment checksums, and unresolved items. Exclude credentials and pairing secrets.
- [ ] Unit. Cover offline hosts, paginated history, missing attachments, duplicate names, and interrupted export. Report every gap. Never mark a partial archive complete.
- [ ] Live. Export a fixture with one disconnected machine. Reconnect and retry. Compare source IDs, counts, and checksums. Open the archive offline with the verifier. Leave originals untouched.
- [ ] Perf. Time export of a fixed 100-chat fixture against reading the same pages and attachments on main. Fail above twice the baseline.

## E07. Open projects through Git and the local filesystem

- [ ] Check the E07 row. Register approved roots. Discover existing folders with git worktree list --porcelain -z. Match the canonical repository and path before reusing a checkout. Support plain folders. Run Git with argument arrays. Cover file reads, edits, search, diffs, hooks, and branch operations.
- [ ] Unit. Reject path escapes, including symlinks and Windows junctions. Preserve dirty, locked, detached, and in-use checkouts. Retry creation without duplicating a folder.
- [ ] Live. Open an existing folder with spaces and uncommitted edits. Create a sibling branch, edit a file, inspect its diff, and reopen. Verify the original files and branch remain unchanged.
- [ ] Perf. Time project selection to a populated file list on the same repository.

## E08. Start and resume a chat directly

- [ ] Check the E08 row. Persist host, project, provider, provider session ID, turn ID, and last acknowledged event. Connect Codex first through its app server. Qualify Claude and Antigravity (`agy`) separately. Keep retired Gemini conversations read-only. Start any new Antigravity chat with a fresh provider ID. Test each installed version's structured stream and resume capabilities. Keep terminal-only providers in their supported mode.
- [ ] Normalize messages, tool approvals, attachments, cancellation, history, and usage at the provider boundary. Refuse unsupported permissions. Reconcile uncertain turns before retry. Never substitute a different conversation.
- [ ] Unit. Simulate duplicate events, a crash after send, missing credentials, denial, and a stale resume ID. Require one recorded turn and no unauthorized tool call.
- [ ] Live. With Orca absent, start a real chat for each supported provider. Attach a file, deny a write, cancel a turn, restart, and continue the same conversation from the phone. Verify the file stayed intact.
- [ ] Perf. Time send to local submission acknowledgement with a fixed provider fixture.

## E09. Route unattended work through the same session owner

- [ ] Check the E09 row. Move bots, tickets, teams, schedules, workflows, and CLI delegation to E08. Key each submission by caller and request ID. Keep project selection and usage limits.
- [ ] Unit. Replay a schedule tick and a disconnected worker acknowledgement. Require one task and one reply.
- [ ] Live. Start a ticket in chat, delegate through the CLI, disconnect, and reopen. Verify the reply returns to the original thread once. Check the same path from a scheduled workflow.
- [ ] Perf. Time ticket submission to persisted queue receipt with a local worker.

## E10. Connect a second Pitter machine

- [ ] Check the E10 row. Extend the authenticated Pitter device connection with scoped execution permissions and capability negotiation. Require explicit enrollment, short-lived single-use codes, and revocation. Keep provider credentials local. Keep record sync separate from command execution.
- [ ] Unit. Reject an expired code, replay, revoked connection, and commands outside the selected project. Check version mismatch and reconnect.
- [ ] Live. Pair a Mac and Windows PC without Orca. From a phone, open a remote terminal and chat. Disconnect the network and reconnect. Confirm the process stayed on the chosen PC. Revoke access and verify further commands fail. Recheck SSH and SFTP.
- [ ] Perf. Time reconnect to an interactive remote terminal on the same LAN.

## E11. Close the remaining device and settings gaps

- [ ] Check the E11 row. Move each remaining E01 operation to its owning Pitter service. Cover browser control, screen and computer input, Android mirroring, emulators, tunnels, speech, notifications, usage, project preferences, MCP, plugins, and cleanup rules. Source scrcpy independently and preserve its notices.
- [ ] Unit. Check unavailable devices, revoked screen access, invalid settings, and capability negotiation. Require an explicit result for every inventory row.
- [ ] Live. Drive a remote browser, mirror an emulator, send input, close the tunnel, and confirm input stops. Change a project setting and verify it after relaunch. Attach the remaining E01 scenarios individually.
- [ ] Perf. Time input to a visible change on a fixed local screen fixture.

## E12. Switch existing installations safely

- [ ] Check the E12 row. Pause new submissions and drain active work before switching. Leave live legacy processes alone. Take a consistent SQLite backup and snapshot managed attachments. Validate E06 archives in staging. Support direct upgrades with local data only. Require a new pairing for remote execution.
- [ ] Map records by source host and stable ID. Validate paths and checksums before committing. Keep unmatched history readable when available. List inaccessible records and missing files. Offer a new linked chat when the provider cannot resume. Never silently discard history.
- [ ] Unit. Interrupt each checkpoint, rerun import twice, and compare IDs, counts, checksums, and references. Reject unsafe archive paths. Test rollback on a copy.
- [ ] Live. Upgrade a paired profile and an offline profile. Verify history, attachments, branches, terminal records, and permissions. Rehearse rollback before accepting writes. After new writes, preserve both stores and reconcile changes before restoring. Block cutover on unexplained loss.
- [ ] Perf. Time startup after migration against main with the same populated profile. Record the one-time import separately.

## E13. Remove the dependencies and prove a clean release

- [ ] Check the E13 row. Delete the connector, adapters, RPC types, local pairing CLI, flags, source resolver, vendor bundles, compatibility tests, and obsolete CI steps. Update setup guides and installed skills. Audit copied code and assets against every notice. Keep attribution, historical records, and any required license text.
- [ ] Unit. Make E01 reject executable references, dynamic loads, bundled copies, upstream fetches, and stale lockfile edges. Allow documented historical text only. Scan unpacked installers, native children, and generated extension files.
- [ ] Live. On clean Mac and Windows runners without Orca, block its downloads and start without caches. Run pnpm install --frozen-lockfile, pnpm check, pnpm build, both installer jobs, and mobile builds. Install each artifact. Repeat E02 through E12 without the old application, using saved archives for import. Collect process and network logs. Require zero Orca calls or artifacts and no unresolved parity gaps.
- [ ] Perf. Compare clean build duration and installed launch time with the last paired release on identical runners. Apply the common limits separately. Keep the prior installer and backups until the upgrade drill passes.
