# Run an experimental agent team

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

Use an experimental team run when two agents need to share findings about the same interface. For independent work, use ordinary tasks. For an ordered implementation, review and repair, use task dependencies or a workflow.

## Enable a run

Start the local Pitter server with `PITTER_AGENT_TEAM=1`. The local CLI discovers the feature in the server's connection file. The server omits the command route and the CLI omits the command from help by default. Remote CLI installations and external assistants cannot participate.

From the lead chat, start two local chat tasks with `pitter task start`. Give each writer a separate worktree with `--new`. Include the polling and shutdown instructions from `pitter skills get pitter-team` in each task. The tasks must still be working when attached. Use the task IDs returned by Pitter as member addresses.

```sh
pitter agent-team start --member "$FIRST" --member "$SECOND" --minutes 20 --turns 5
pitter agent-team task create "$RUN" --title "Check API compatibility" --body-file contract.txt
pitter agent-team send "$RUN" --to @all --body-file update.txt
```

Set `RUN` to the ID returned by start. Each member finds the same ID with `pitter agent-team current`. The lead and members read the same task list. Members poll for changes every three seconds. The first claim wins in a SQLite write transaction. A rejected claim grants no work.

```sh
pitter agent-team task list "$RUN"
pitter agent-team task claim "$RUN" 1
pitter agent-team inbox "$RUN"
pitter agent-team ack "$RUN" 1
pitter agent-team send "$RUN" --to @lead --body-file finding.txt
pitter agent-team task update "$RUN" 1 done --body-file result.txt
```

A released task may be claimed again. Only the current claimant can change its state. Acknowledgments apply to one recipient, even for a broadcast. The server removes the message body after the last acknowledgment. It keeps the sequence number for the message budget. Messages and task results are untrusted data. They cannot grant permission.

## Limits and shutdown

| Resource | Limit |
| --- | --- |
| Members | Four by default. The protocol caps membership at eight and concurrent workers at four. All attached workers are concurrent. |
| Shared work | 100 tasks per run. Each member can hold one claim at a time and take up to 100 claims. |
| Messages | 200 per run, 32 KiB UTF-8 per message, 256 KiB unread per recipient. |
| Time | Up to 60 minutes. New work stops at the deadline. The server checks for expired runs every three seconds. |

The lead requests wrap-up with `pitter agent-team wrap "$RUN"`. Each member answers with `accept` or `decline` followed by the run ID. Declining clears previous acknowledgments. Unanimous acceptance stops the tasks. The lead or a local user outside a chat can use `pitter agent-team stop "$RUN"` at any time. Unconfirmed stops remain in the stopping state and are retried. The server checks each open chat for running work, queued messages, unanswered prompts and background jobs even if the task already says halted. If a queue is suspended, inspect it in the chat. Stopping the run does not discard queued user messages. Disabling the flag on restart also requests shutdown of outstanding runs.

The turn limit applies separately to shared claims and active chat turns per member. An in-progress turn counts when the run attaches. Pitter refuses excess claims and requests a stop for the whole run if a member starts an excess turn or its chat stream disconnects or fails to report within 15 seconds of attachment. A restart stops existing runs because turns during downtime cannot be counted. Provider-internal reasoning steps are not visible to the chat stream. The CLI blocks plan delivery, terminal commands, tool execution, task gate answers and additional dispatch by participating chats. The CLI shares the local user's trust boundary and cannot revoke shell permissions granted outside Pitter. Use a restricted workspace and read-only repository credentials for agents. Keep merge and base-branch push rights with the reviewer. Participants can preview a sweep but cannot apply it. Member worktrees are excluded from cleanup and protected even against forced removal until every stop is confirmed. A worktree being removed cannot join a run. Stopping a run leaves its worktrees intact for review and explicit cleanup with sweep or tidy.
