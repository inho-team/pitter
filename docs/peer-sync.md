# Sync records between computers

[Documentation](README.md) · [Connect devices](README.md#connect-devices)

Use **Computer sync** to share records between independent Pitter servers. Each computer keeps its own database and can work offline. To use one server from several devices, follow the [remote connection guide](desktop.md) instead.

Before connecting, review [what the group receives](#data-and-execution). Existing messages and extracted text can reach every linked computer.

## Connect computers

1. Use a desktop build with system keychain access. Start with disposable profiles when testing sync. Back up existing records before connecting the servers. Use separate profiles, since copying an enabled database duplicates its author identity.
2. On one computer, enable Tailscale access in remote settings. Under **Computer sync**, choose **Create invitation**. Keep the QR code and text private. It expires after five minutes or one successful claim. A new invitation invalidates the previous one. Hiding a code leaves it valid until then.
3. On the other computer, scan the QR code or paste the invitation. Verify the computer address before choosing **Connect and sync**. Either computer can originate changes. The joining computer contacts the inviting one every five seconds over Tailscale HTTPS.
4. Check the last contact time and create a test ticket on each computer. Match tickets by ID. Display numbers are local and can differ.

Each link connects two computers. If A connects to B and B connects to C, changes can travel through B, including data from before pairing. For A and C to exchange changes while B sleeps, connect A to C directly or use group setup. No computer needs to stay on for another to work locally.

## Set up three or more computers

1. Connect the computers into one group using ordinary invitations. For example, pair A with B and C with B. Turn on Tailscale access on each computer.
2. While they are all online, choose **Allow group setup for 5 minutes** on each participating computer. This trusts every participating intermediary to introduce other computers. Use it only for a group you control.
3. Check the list on each computer. For three computers, each should list two others with recent contact times. For N computers, expect N minus one direct connections per computer, up to 64. If a link is missing, repeat setup with the devices online or pair them directly.
4. Choose **Stop group setup** or let the five-minute window expire. Existing connections remain active. Removing a link also ends setup on that device. Keep group setup off after excluding a computer.

During setup, authenticated neighbors exchange temporary identifiers and Tailscale addresses and relay single-use invitations bound to the destination device ID. Setup state lives in memory. Each new connection obtains its own credential directly from its peer.

## Data and execution

| Shared across the connected group | Kept on the original computer |
| --- | --- |
| Ticket fields, teams, bot profiles and instructions | Local numbers, live agent sessions, worktree bindings and terminal output |
| Channel and direct message text, room membership | Attachments, session references, active dispatch and tool permissions |
| Project and group names as reported by the local tree | Source repositories, paths, worktrees and live files |
| Workflow definitions | Automatic execution permission and run state |
| Knowledge topics, extracted text up to 50 million UTF-16 code units per source, saved answers | Original files, local AI permissions, search index and running requests |

Free text can contain secrets. All peers in the connected group can receive it. Only connect computers you trust with the entire shared dataset. Device registrations, keychain entries and mail account passwords are excluded. Use file transfer separately for files you need. Imported knowledge starts with AI access disabled. Removing a shared source hides it from remote indexes but leaves the original files on their computers.

Automatic workflow triggers belong to their creator computer. Receiving changes never replays ticket events or submits chat messages to agents. An imported workflow change disables automatic execution until reviewed on its creator. If that computer sleeps, scheduled jobs wait for a future trigger. Independent manual runs are separate requests. A running shell, pending approval or agent process stays on its original machine.

## Offline changes and disconnection

A local transaction stores each shared edit with a per-record version vector. Each direction advances its own cursor in small batches. Replaying a batch is safe. Independent fields merge. Concurrent edits of one field keep both values and select one deterministically for display. Open **Computer sync** to copy the alternatives and edit the field to a new value to combine them. A deletion wins over an offline edit. Recover the retained text in a new record.

**Disconnect** stops one direct link. If the other endpoint is offline, remove its stale entry there too. Existing copies remain. A different route through another computer can still deliver updates. To exclude a lost device, revoke its Tailscale access and remove its link on every neighbor. Disconnect does not erase previous copies or revoke phone registrations.

## Phone access

Choose one computer to show the QR code. On each additional computer, open **Computer sync** and choose **Include this computer in their phone QR code** next to that computer. Only allow a computer you control. For five minutes the selected computer can register one phone on your behalf. You can stop sharing before the code is claimed. Only the latest selection is active.

When each computer shows as ready, create a fresh **Add phone** QR code on the chosen computer. Scan it once in the updated mobile app, check all the addresses and confirm. If already connected, use **Add another computer**. The app skips existing addresses. A group can include up to eight directly linked computers in the same tailnet. Each phone registration uses a separate one-time code. The phone contacts each computer directly. If a computer is unavailable, refresh the shared codes and try again. Older apps and the short code register only the computer showing the QR. The phone tries other registrations when its current computer is unreachable. It keeps each credential bound to its own address. A revoked registration requires pairing again. An open ticket form, drafts, pending uploads and queued messages hold the connection on the originating server. If a connection drops while editing a ticket, wait for that computer to reconnect before saving. Closing the form discards unsaved changes. Check the current address in Settings. **Computers** lists the other registered addresses. Pairing a phone does not merge computer databases.

## Verification on 2026-12-27

See the separate [v0.5.0 and candidate comparison](desktop-comparison.md) for packaged upgrade results.

The macOS and Windows 11 hardware check ran the server's peer transport and ticket services with independent temporary SQLite profiles. A test HTTPS listener restricted to the Windows peer on Tailscale used a temporary certificate. A test secret store held the link token in memory. Each computer received the other's ticket. A tag edit on the Mac and a body edit on Windows survived a round trip on both machines.

Three running servers also formed a triangle from two links through a simulated Tailscale proxy. With the original intermediary shut down, a new ticket reached the other server directly. The automated tests cover a three-database partition with each computer offline in turn, reconnection, concurrent edits and deletion, invalid batch rollback, migration from v9, disabled remote execution, local field exclusion and revoking a link with pending data. Chromium read the generated invitation through a simulated camera. Mobile tests simulated separate server registrations, disconnection, secure storage failure and reconnection during a switch.

An isolated iOS 27.2 simulator ran the current connection provider with two real Pitter servers, test Orca services and loopback HTTPS proxies. After the first proxy disconnected, the app opened the second server's WebSocket. On relaunch, the second server was still active and the first registration was retained in Expo SecureStore. This was an integration harness using an older native simulator shell. Its missing DeviceStorage module was replaced only in the test bundle with a stub that rejects file writes. It did not exercise drafts, attachments or the full navigation UI.

### Packaged desktop restart check

At commit `8f59fc59d`, locally packaged macOS and Windows x64 apps joined a disposable third Pitter server through real Tailscale Serve. Each app used its own test profile and the packaged Electron credential store. The UI driver pasted a one-time invitation and clicked **Connect and sync**. Each computer received a ticket and sent a reply. After each process exited, the fixture created a new ticket. Both apps received and answered their new tickets on relaunch without another invitation. The fixture used test Orca services. These unsigned Windows and ad hoc signed Mac QA packages included a test entry point and omitted the video engine.

During the first Windows attempt, the default Serve port had been redirected to a different local server. That server rejected the request. The successful Windows test used a separate Serve port mapped to the fixture. If a computer cannot connect, check that the invitation's Tailscale address still routes to the intended profile. A different profile now rejects the request before consuming a code or counting a failed guess.

A separate [Windows upgrade with a live registration](desktop-comparison.md#windows-upgrade-with-a-live-registration) passed. Camera scanning and failover on a physical phone remain unverified.

### Android failover check

An Android API 36 emulator registered with two independent Mac server profiles by entering their one-time codes over Tailscale HTTPS. Both used test Orca services. The QA app used a separate application ID and had over-the-air updates disabled. When the first endpoint went offline, the app switched to the second, retained that choice on restart and saved a new ticket only on the second server.

In the reverse direction, interrupting the connection while writing a new ticket erased the title. To check the fix, leave the alternate server online and disconnect the active server with the ticket form open. Wait through at least one retry. The title should stay visible and saving should remain disabled. Reconnect the original server, save and check both profiles. Only the original should contain that ticket. Disconnect again outside the form and verify that automatic switching resumes.

## Protocol compatibility and recovery

A caller advertises the highest backward-compatible version in `X-Pitter-Sync-Version`. The JSON request stays compatible with strict version 1 listeners. A missing header or an unversioned response means version 1. A version 2 listener replies to compatible callers with `version: 2` and a count of rejected records. Probes and unlink requests keep the original response shape. New shared fields still need a compatible projection before they can be sent to an older reader.

An upgraded receiver skips records that fail schema or merge validation and commits valid records together. A storage error still aborts the transaction. Logs report error categories at most once a minute per category and omit tokens and document contents. A skipped record remains on the sender. To replay unchanged records after updating both computers, disconnect and pair again.

Only successful version 2 exchanges count toward deletion compaction. An offline computer, an older link or a rejected record holds back the acknowledgment for that direction. After all current links confirm a sequence, each pass can compact up to 128 deletions without conflict fields. The original sequence, record identity and version vector remain available to new links and stale copies. This reduces storage and keeps clean deletions out of conflict scans. It does not erase the causal history needed to prevent deleted items from returning.
