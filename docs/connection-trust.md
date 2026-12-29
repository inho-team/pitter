# Database and Unity permissions

[Documentation](README.md) · [Connect devices](README.md#connect-devices)

Check the permissions on each connection before sharing access. Database roles determine which statements can run. The [Unity adapter](../packages/game-unity/README.md) can execute project code.

## PostgreSQL

Use a read-only database account for browsing. Leave certificate verification on. The default verifies the server certificate and encrypts the connection. Turning TLS off sends plaintext, including the final hop from an SSH jump host. There is no encryption-only mode. Unknown modes fail before connecting.

Write confirmation applies to the current tab. This is an accidental-edit safeguard for a person already authorized to use a writable connection. An authenticated client can set confirmed itself. There is no independent approval token or proof of a human decision. Keep tab confirmation for interactive SQL, where a second challenge in the same client would not establish a separate approver. Never grant a writable connection to a client you trust only to browse. Use database roles for that boundary and database audit logs for attribution.

Production and read-only settings, the connection revision, the statement allowlist, single-statement protocol and read-only transactions remain server controls. Do not log raw SQL or query parameters into browser history for auditing.

## Unity editor bridge

A local bearer token grants access to the editor. Treat it as permission to run project code. Keep the editor and workspace under a trusted account. Do not share the descriptor.

| Command | Effect |
| --- | --- |
| hierarchy.read | Reads scene names and hierarchy. |
| asset.read | Reads a project text asset. |
| asset.patch | Writes an asset and refreshes imports. C# and assembly definition edits can compile and execute code. Importers may also run code on data changes. |
| console.poll | Reads editor logs that may contain private values. |
| screenshot.capture | Renders a scene and writes an image. |
| playmode.enter | Starts project code. |
| playmode.exit | Stops play and invokes lifecycle callbacks. |
| compile.status | Reads compile, reload and play state. |

Keep asset.patch internal. No server command, CLI, MCP or Studio action should expose it. Before exposing data writes, require review of the project, canonical file path, diff and expected revision. Recheck those values at execution. Reject .cs and .asmdef through any data approval. Code changes require a separate explicit code execution approval with the same binding, even for an already approved project. A revision check alone does not constitute consent.

The editor creates Library/Pitter/bridge.json exclusively. It restricts the descriptor to the current user before writing the token (0600 on Unix, a protected owner ACL on Windows) and removes it on orderly shutdown. A crash can leave a stale descriptor. The bridge tests reject broad Unix permissions and invalid credentials. The opt-in live editor test checks Unix file mode while connected and removal after exit.
