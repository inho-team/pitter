# Computer sync in development builds

The v0.5.0 download still uses a Mac server. In this branch, each Mac or Windows x64 computer can run its own server and retain its own SQLite database. Sync is optional. There is no elected leader.

## Connect computers

1. Use a desktop build with system keychain access. Start with disposable profiles when testing this branch. Back up existing data before merging workspaces. Use separate profiles, since copying an enabled database duplicates its author identity.
2. On one computer, enable Tailscale access in remote settings. Under **Computer sync**, choose **Create invitation**. Keep the QR code and text private. It expires after five minutes or one successful claim. A new invitation invalidates the previous one. Hiding a code leaves it valid until then.
3. On the other computer, scan the QR code or paste the invitation. Verify the computer address before choosing **Connect and sync**. Either computer can originate changes. The joining computer contacts the inviting one every five seconds over Tailscale HTTPS.
4. Check the last contact time and create a test ticket on each computer. Match tickets by ID. Display numbers are local and can differ.

Each link connects two computers. If A connects to B and B connects to C, changes can travel through B, including data from before pairing. For A and C to exchange changes while B sleeps, connect A to C directly. Pair every pair for full connectivity. No computer needs to stay on for another to work locally.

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

Register each computer separately with its own **Add phone** QR code in the development mobile app. The phone tries other registrations when its current computer is unreachable. It keeps each credential bound to its own address. A revoked registration requires pairing again. Drafts, pending uploads and queued messages hold the connection on the originating server. Check the current address in Settings. Pairing a phone does not merge computer databases.

## Verification on 2026-12-27

The macOS and Windows 11 hardware check ran the server's peer transport and ticket services with independent temporary SQLite profiles. A test HTTPS listener restricted to the Windows peer on Tailscale used a temporary certificate. A test secret store held the link token in memory. Each computer received the other's ticket. A tag edit on the Mac and a body edit on Windows survived a round trip on both machines.

The automated tests cover a three-database partition with each computer offline in turn, reconnection, concurrent edits and deletion, invalid batch rollback, migration from v9, disabled remote execution, local field exclusion and revoking a link with pending data. Chromium read the generated invitation through a simulated camera. Mobile tests simulated separate server registrations, disconnection, secure storage failure and reconnection during a switch.

Physical camera scanning, OS keychain persistence across installed builds, production Tailscale Serve routing and failover on a physical phone remain unverified together.
