# Save and check a private copy of your chats

Use the compatible Pitter release while the paired computers still have access to your conversations. Run the command on the computer that hosts Pitter. Connect the other computers first. Wait for their session lists to load. A computer whose list is still loading cannot provide conversation history. Let current replies finish before you start because the computers can change independently during a read.

Choose a new file in a private folder on a local file system that supports hard links. Keep the folder off shared drives. The archive is readable text with embedded images. It can include anything someone typed or attached, including passwords pasted into chat. Pitter excludes saved credentials, connection settings, pairing codes and tool payloads.

```sh
pitter export chats chats.ndjson
pitter export verify chats.ndjson
```

The verifier works offline. It checks the format version, record order, counts, completion flag, archive checksum and each attachment checksum. It never opens project paths or extracts files. A checksum detects damage but cannot authenticate the source of a file.

Both commands exit with 0 for a complete archive. A partial archive also passes the integrity check, but the command reports missing items and exits with 1. Reconnect unavailable computers and retry with a new filename. Keep the first file until you have checked the second.

```sh
pitter export chats retry.ndjson
pitter export verify retry.ndjson
```

A failed read or write can also return 1. The command only publishes a file after checking it. It never replaces an existing file. A crash can leave a private file ending in `.partial`. Ignore these files when choosing an archive. The command does not change the original sessions or attachments.

## Check what was saved

Open the archive locally in a text editor that can handle long lines. Version 1 uses one JSON object per line.

- The first line lists registered devices, local rooms, messages, session links and task references.
- Project records include paths and branches. The export covers open sessions and sessions referenced by saved channels, bots, the assistant and tasks. It does not scan unrelated provider files or discover closed chats that Pitter no longer references.
- Match sessions by device and session ID. The same display name can appear on multiple devices. The newest page comes first. Within each page, entries run from oldest to newest.
- Match each image by device, session, message ID and attachment index. The SHA-256 checksum covers the decoded bytes. Pitter only reads images that the conversation source makes available through its image reader.
- Search for `"type":"gap"` to locate missing attachments, generated visuals, unavailable histories and other gaps. A terminal can supply only recent entries and cannot supply its provider ID through this reader. Its archive stays partial.
- The final line gives the counts and a SHA-256 checksum over the preceding lines, including their LF endings. An interrupted file without this line cannot pass verification.

## Reproduce the fixture checks

Run these tests from the repository root with dependencies installed and the pinned build input available.

```sh
pnpm --filter @pitter/server exec vitest run test/export-flow.test.ts test/chat-archive.test.ts test/cli-git.test.ts --maxWorkers=1
pnpm --filter @pitter/cli exec vitest run test/export.test.ts test/correction.test.ts --maxWorkers=1
PITTER_EXPORT_BENCH=1 pnpm --filter @pitter/server exec vitest run test/chat-archive.test.ts --maxWorkers=1 --reporter=verbose
```

The integration test uses two simulated devices and a temporary database. It disconnects one device, checks the partial file, reconnects, compares identifiers and image checksums, then verifies the second file with no connection. The optional benchmark alternates five source reads with five archive writes after warmup. Each pass reads 100 conversations with two pages and two images each. It fails when the median server archive time exceeds twice the median read time. This local fixture excludes network latency and CLI verification.

## Rehearse an upgrade

Use a private **copy** of the profile for the rehearsal. Finish pending replies, stop taking new work, let running tasks finish and quit the old Pitter instance before copying the profile. Leave live terminals and processes on their original computer. Never open the same database with two installations. Keep the old installer, the original profile, its associated keychain and the export. A file copy alone cannot move OS-protected credentials to another account.

At first independent startup with an existing profile, Pitter stages the SQLite database with its journals and the managed attachments directory. It checks that the source has not changed and validates the staged database before publishing a private snapshot. The snapshot lives in `upgrade-snapshot-v1` next to its manifest. Keep these together. The snapshot excludes temporary browser uploads and files still on remote computers. A missing or changed snapshot stops startup. Preserve both copies and investigate before retrying.

Use the local CLI on the computer hosting the copy. An import never sends messages to a provider or opens a path recorded in the archive.

```sh
pitter export verify chats.ndjson
pitter archive import chats.ndjson
pitter archive list
pitter archive read <source-host> <source-session>
```

The current importer accepts a single archive up to 256 MiB. Import verifies the whole stream, including each attachment, before one database transaction. Importing the same file again leaves the records unchanged. Conflicting records abort the transaction. Do not split files by hand. A partial archive returns exit code 1 and keeps readable history with its gap report. Compare the counts and checksums with the original export, including terminal records and project branches. Keep any unexplained gap on the original installation until it is resolved. Import a replacement archive into a new rehearsal copy if it conflicts with a partial import.

Open a local folder in Pitter and check the project list. Pair remote computers again before running commands there. To start a linked chat, explicitly choose the new folder and provider, then supply a new message. This sends only the new message. Archived conversation text, images and provider IDs are not forwarded automatically.

```sh
pitter archive link <source-host> <source-session> <local-worktree> <agent> <new-message>
```

Before accepting writes, rehearse recovery with `restoreUpgradeSnapshot` from the server storage module. It verifies the original snapshot before copying into a new folder outside the active profile. Open only the copy with the corresponding prior release. Check counts and file checksums. After any new work, preserve both profiles, export the new records and reconcile changes before deciding which copy to use. Never restore over a profile containing unreviewed writes.
