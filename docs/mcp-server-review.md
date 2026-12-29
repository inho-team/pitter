# Review a pasted MCP server

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

Keep the pasted configuration private. Check command arguments for sensitive data before sharing your screen.

1. In **Settings**, paste an address, a command, or an MCP configuration.
2. Select **Review servers**. Inspect the destination or the program and its arguments. The preview shows environment and header names without values.
3. Choose **Edit** to correct the input or **Add** to use the reviewed configuration.

## When to review again

The host resolves names and transport first. Older hosts supply a single
command line or URL as the detail. When it matches a pasted JSON entry,
Pitter preserves the argument boundaries and lists key names. A process-local
fingerprint binds the exact paste and host preview, including hidden changes.
Adding repeats the host preview and compares all entries before calling Add.
If the paste, host response or server process changes, review it again.
