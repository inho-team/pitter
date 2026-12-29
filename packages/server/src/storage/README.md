# Pitter's SQLite storage

[Documentation](../../../../docs/README.md) · [Implementation references](../../../../docs/README.md#implementation-references)

The server opens a single `pitter.db` in the user data folder. Hosts, devices and settings are managed in `hosts.ts`, `devices.ts` and `settings.ts`. Other features use the dedicated tables registered in `repositories.ts`. Repository lists use `created_at` and then `rowid` to preserve insertion order within a millisecond.

## Changing the schema

- In `migrations.ts`, keep the order and content of released steps and add new functions at the end of `migrations`. SQLite's `PRAGMA user_version` is the number of the last step that succeeded.
- Version 0 is an empty DB or an existing `docs`-based DB. Version 1 moves 16 kinds of documents into dedicated tables. It keeps each document's original JSON and exposes ticket numbers, assignees and so on as generated columns. If documents of unknown kinds remain, `docs` is preserved.
- A DB newer than the version the app supports is not opened. If an error occurs during migration, the schema, data and version are restored together. To go back to an older app after a successful migration, use a backup from before the migration. Older apps cannot read the separated tables.
- Tests for a new step include starting from the previous version, running again, and retrying after a failure. Do not point the test path at a real user DB.

## Startup and recovery

Before upgrading a nonempty database, Pitter uses SQLite `VACUUM INTO` to save a standalone snapshot, including committed WAL entries. It keeps the three newest `pitter.db.backup-v<version>-<timestamp>` files. Treat these files as private data. They can contain records deleted after the snapshot. An unsupported version stops startup without creating a backup.

If SQLite reports corruption during the startup check, Pitter moves the database and remaining journal files to `pitter.db.broken-<timestamp>` and matching suffixes. Quit to recover data. With Pitter closed, keep the quarantined files together and copy a compatible backup to `pitter.db` in the same directory. Keep its permissions at 0600. Restarting with an empty database leaves the quarantined files in place and skips importing the old `krill.db`.

## Saving several changes together

Run writes on the same connection synchronously inside `store.transaction`. Do not nest transactions or wait for network responses. When several services are involved, as in deleting a member, the calling service opens the transaction and synchronous listeners use the same connection. Notifications to the screen and in-memory updates happen after the commit. When changed state must be read inside the transaction, pass a function that restores the arrays on failure as the second argument.

## Version 12 storage and query plans

The migration moves each message in `pitter.channels.v1` (or its older `krill.channels.v1` key) into `channel_messages`. The setting retains rooms, runs, sessions, profiles and the revision. The original snapshot is in the pre-upgrade backup. Duplicate message IDs abort the migration so an older entry cannot be silently replaced. Restoring the backup also restores the old replica cursors.

The channel service loads history on startup and after remote changes. Local posts pass only the appended messages to storage. Peer batches upsert the messages they changed. The ten preceding posts for a bot prompt come from a room and thread range. Local history keeps insertion order. Synced history orders by timestamp and ID so equal timestamps agree across peers.

The synthetic fixture in `test/channel-storage.test.ts` uses 1,000 messages with 1,024 ASCII characters each. Its original JSON is 1,148,856 bytes. Appending one such message to an otherwise unchanged fixture would write 1,150,007 bytes of JSON in version 11. Version 12 writes 63 bytes of metadata and a 1,150-byte message. These are serialized payload sizes, excluding SQLite pages, indexes, the journal and optional replica data. The test uses triggers to detect writes of unchanged history.

The repository SQL orders whole lists, while status and assignee filters run in memory. Indexes cover creation order for tickets, workflow runs, tasks, notes and knowledge answers, and the maximum ticket number used during sync. The test checks `EXPLAIN QUERY PLAN` for ticket ordering, numbering and the synced thread range.
