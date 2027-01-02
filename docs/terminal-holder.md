# How local terminals survive a daemon update

[Documentation](README.md) · [Connect devices](README.md#connect-devices)

[Issue 408](https://github.com/inho-team/pitter/issues/408) covers terminals that the Pitter daemon creates on the same computer. New Windows and Mac daemon installations support terminals by default. With `--no-terminals`, the daemon shares the screen only. Existing Orca sessions keep their original owner. An SSH connection has no remote holder, so a lost connection ends the session with `ssh_lost`.

## Process lifetime

The daemon starts a separate holder from its own bundle. It authenticates over a local socket or a Windows named pipe. The holder communicates over private standard streams with a Node.js process that runs node-pty. Windows uses Microsoft ConPTY. macOS and Linux use Unix PTYs. The driver closes its shells when the holder closes the input pipe.

The holder keeps reading output while the daemon is away. It exits after 15 seconds without a live terminal or pending command, even when a daemon remains connected. The next terminal starts a new holder.

Each installed version has its own socket. The new daemon recovers sessions from earlier holders and asks them to drain. Only the current holder accepts new terminals. Draining holders exit when the last terminal ends. The daemon identifies sessions by holder PID and PTY number. It uses the original commands when attaching to an older native host.

## Unexpected holder loss

On Linux and macOS, each new local terminal receives a random `PITTER_SCOPE` value with a monotonic timestamp. Its children normally inherit that value. During recovery the daemon checks that the recorded holder has disappeared before looking for leftover programs owned by the same user. A disconnected socket alone is insufficient. A normal shell exit or an explicit terminal close skips this cleanup. Windows continues to use job objects.

The daemon keeps a private record for each launch next to `session.json`. The holder removes that record when the shell exits, even while the daemon is disconnected. Older holders that cannot remove records do not participate.

The daemon checks process start times, scope values and parent links. It excludes Pitter runtimes marked with `PITTER_RUNTIME=1` and their descendants. A detached program that retains its scope can still be found. A program that both detaches and clears its environment (for example with `setsid` and `env -i`) can escape detection. Missing records or restricted access to process information can also leave programs running.

The daemon retries an empty first scan once after 50 ms. It sends SIGHUP, waits 500 ms, sends SIGTERM, waits another 500 ms, then sends SIGKILL and waits 2 seconds. It checks for survivors before each stage and stops when none remain.

## Upgrade requirements

Use the full installer for the first upgrade. Updating the daemon script alone leaves the driver and native modules missing. A rollback uses the previous runtime together with the previous application. On Windows, verify detached child cleanup and test signed modules with Smart App Control enabled before release.

## Output recovery

The holder keeps the last 4 MiB of raw output and a running byte count per PTY. On reconnect, the daemon sends its last logged offset. The holder returns later bytes and resumes streaming at the end of that snapshot. If the missing output exceeds the buffer, the daemon appends the available tail and marks a `gap`. Older native hosts keep their original 512 KiB replay buffer and comparison rules.

The daemon interprets the screen. After each 4 MiB of log frames it saves the screen and scrollback by atomically replacing `checkpoint.json`. An idle screen needs no periodic writes. If the holder disappears, the daemon restores the last checkpoint and replays later log entries. Before the first checkpoint it replays the full log. It marks a gap because it cannot recover bytes that existed only in memory. By default, the terminal shows that the shell ended. Recovery never repeats the original command.

## Automatic shell recovery

The local terminal menu stores the recovery preference in the `keep` field of each session's `session.json`. A surviving holder reconnects the existing shell. A recorded normal exit ends recovery.

If both the holder and shell disappear, recovery inserts a separator and opens a new shell with the original starting folder and dimensions. It checks the registered shell path again and drops old arguments and agent resume commands. Sessions started directly with an agent resume command use the default shell. The new holder counts output from zero.

Retries wait 1.5, 3, 6, 12, and 30 seconds, then 60 seconds per attempt. After 10 minutes the daemon marks the terminal ended and saves the reason in `recoveryError`. A launch response timeout stops retries immediately to avoid a duplicate shell.

## Damaged session files

Every session keeps its own `session.json`. When the daemon cannot read one, or the file holds a shape this version does not support, it copies the bytes unchanged into `session-backups/` beside the file before anything replaces them, keeps the three newest copies, and logs where the copy is. The first damaged file also stays under the older `session.json.broken` name, so a rollback to an earlier daemon still finds it. If the copy cannot be written, neither the periodic save nor the shutdown touches the original, and the next save tries again. Recovery is manual. The daemon never loads a copy by itself.

After each save the daemon copies the state it just wrote into `session-snapshots/`, at most one copy per 15 minutes and only when it differs from the previous copy. Each copy records its time in its name, so the interval holds across a restart. It keeps the 48 newest copies, which leaves earlier states in place through a run of crashes or a batch of closed terminals. A copy holds the session file alone, never the screen or its scrollback, and carries the same owner-only permissions as the original. Deleting a session deletes its copies with it.

## Agent status

Title detection starts off. When enabled in the local terminal menu, it requires a recognized Claude Code or Codex title and a working or approval indicator for at least two seconds. It installs no hooks and leaves user configuration files intact. Turning detection off clears the inferred status.

OSC 7501 reports take priority over titles. The parent's request or error takes priority, followed by the oldest child request or error, then active work. A working parent's progress overrides the rounded mean of active child percentages. Valid values are integers between 0 and 100. Idle and completed children leave the calculation. Neither reports nor titles run as shell commands.

The daemon follows every OSC 7501 change, including ones too short to reach the session list:

- **Blocked agents.** When Pitter starts an agent in a terminal with a first message, it types nothing while that agent waits for an approval or an answer. Child notes are not typed then either.
- **Unconfirmed starts.** After submitting to an agent that reports its status, Pitter waits up to five seconds for working or blocked. Without either it answers `agent_prompt_stalled`. The message may still be in the terminal, so read the screen before sending it again. An agent that reports no status cannot be judged, so it is neither refused nor called stalled.
- **Finished turns.** `completionSeq` in the session list counts the times the agent itself went from working to idle or done. It is saved in `session.json` and continues after a restart. Restored records, a new shell, a conversation switch and viewing the terminal leave it unchanged. Titles are never counted. A turn that ends while the daemon is away counts once, when the missed output arrives. If the daemon is killed within 0.1 seconds of a turn ending, that turn may be missing from the count. Older daemons do not send the field.
