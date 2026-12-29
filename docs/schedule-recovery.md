# Calendar recovery

The server checks its local calendar every 15 seconds. It saves the last minute checked while there are calendar entries. A new calendar starts with the current minute and does not replay earlier events.

After sleep or a restart, the next check includes missed minutes after the saved check, up to 60 minutes late, on the same local date. For example, an alert scheduled at 09:30 can still fire at 10:30. Its label shows both times as `09:30 → 10:30`. At 10:31 the server skips it. A skipped clock time during a daylight saving change does not create a replacement occurrence.

The same window covers alerts, scheduled workflows and calendar agents. Recurrence rules and completion still apply. Snoozing suppresses the alert. The server records the date and event ID before dispatch so that another tick or restart cannot start the same occurrence twice. If dispatch fails, check the failure notice before starting the work manually.
