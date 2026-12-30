# Managed profiles for local chats

Pitter uses the CLI's normal profile unless you opt in separately for Codex or Claude. Only configure accounts that you are authorized to use. Each CLI enforces its own permissions and usage limits.

## Prepare a profile

Use your Pitter instance's private data directory as the root. Create a real directory for each profile you want to use. Prepare and sign in to each one yourself with the provider's CLI, using `CODEX_HOME` for a Codex directory or `CLAUDE_CONFIG_DIR` for a Claude directory. Keep these variables local to the sign-in command. Keep the folders private and outside shared project folders.

For example, a setup with two Codex profiles and one Claude profile would have these paths relative to the data directory.

```text
provider-profiles/
  codex.json
  codex/
    studio/
    personal/
  claude.json
  claude/
    office/
```

Create `provider-profiles/codex.json` with the following contents.

```json
{
  "profiles": [
    { "id": "studio", "label": "Work" },
    { "id": "personal", "label": "Personal account" }
  ]
}
```

For Claude, create `provider-profiles/claude.json` with its own list.

```json
{ "profiles": [{ "id": "office", "label": "Work" }] }
```

Each file accepts up to 32 profiles and 16 KiB of UTF-8 JSON. Use unique IDs with 1 to 64 ASCII letters, digits, hyphens or underscores. Case-only differences, Windows device names and `default` are reserved. The ID must match the directory name. Use regular files and directories. Symlinks, junctions and hard-linked manifests are rejected.

Labels are optional and appear on connected devices. Choose a short public name. Omit credentials, email addresses, commands and paths. Pitter reads only the manifest and directory metadata for selection. The CLI manages its own files. When a profile is selected, Pitter sets the appropriate home variable for that CLI's child processes and drops inherited API key or token overrides for that provider. Leave account details in the provider's own configuration.

## Choose the profile for new chats

Open **Settings → AI account switching** to change the order or pause entries. Pitter starts with the file order. A saved order takes precedence for retained entries. New chats use the first unpaused entry. If every entry is paused, unpause one before starting a new chat. Pitter does not rotate accounts on errors, rejected sign-ins, usage limits or interrupted replies. It never retries a message under another profile.

The choice stays with the chat, including queued messages, resumed sessions and chats reserved for automation. Pausing a profile does not stop those chats. Earlier chats that used the CLI default continue to use it. Keep each profile directory associated with the same account. Pitter checks directory identity and cannot detect a sign-in change inside an existing folder.

Local agent terminals use the same selection for new conversations. Moving a chat to a terminal, forking it or reopening a saved terminal keeps the original profile. Managed profiles stay on this computer. Pitter does not send a profile or its directory to a remote daemon.

If you enable automatic continuation after a usage reset, Pitter requires a fresh reading from the original profile. Codex can check this directly. Claude reports usage during a turn, so another turn on that profile may be needed before automatic continuation is available.

If a managed chat can no longer open, restore its original directory and manifest entry. A different directory with the same name cannot resume that chat. If the original folder is gone, start a new chat.

## Return to the default

To stop selecting managed accounts for new chats, replace that provider's file with `{"profiles":[]}`. This clears the saved order and pauses for the provider. Existing managed chats need their original entries to resume. Removing a previously registered manifest without explicitly disabling it leaves new chats blocked until the file is restored.
