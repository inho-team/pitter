# How file checkpoints work

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

A checkpoint saves local file contents before a Pitter message. Restoring one leaves the conversation and Git index intact. To resume a task without changing files, use a [goal](goals.md).

## Capture files

Orca has no snapshot RPC. Only the paired local host can use this feature. Resolve the root from the host's visible Git worktrees, never from a client path. Use local Git plumbing with optional locks, lazy fetching and external diff disabled. Read the HEAD tree and index separately and include non-ignored untracked paths. Store raw bytes in a private content-addressed SQLite database in the server data directory. This avoids clean filters, remote transfers, new refs, index writes and commits. The UI receives metadata and counts only.

Capture before Pitter dispatches a message (before enqueue for queued messages). The first message of a workflow uses the same dispatch path. Messages sent outside Pitter have no dispatch hook. Capture failures must leave messaging available.

## Restore files

Restores require a fresh idle-agent check, matching branch and index/worktree preview, valid saved content and a durable undo checkpoint. Keep the current index intact. Reject unsafe path types and overlapping committed and local edits. Ignored files never become overwrite targets. The operation cannot lock out unrelated programs. Recheck each destination and retain the recovery snapshot if writing fails.

## Retention and limits

The server retains the latest 20 entries per worktree. The global budget is 500 MiB for unique content plus manifests and metadata, excluding SQLite overhead. Each capture must also fit the byte limit before deduplication. Eviction runs oldest first in the transaction that saves the new entry. If the newest snapshot cannot fit, rollback keeps the existing recovery points. The database is private to the server user and is not encrypted separately.

A snapshot requires an existing HEAD, a complete worktree listing, a local Git executable, and regular files. Unchanged symbolic links are recorded without following them. Changed links, submodules, unresolved merges, active rebases and ambiguous host ownership block restoration. Exact-content moves appear as renames. A move with edits can appear as a deletion and an addition. Restoring never changes the conversation. Open editor buffers, permissions beyond the ordinary file mode, extended attributes and empty directories are outside the snapshot.
