# Pitter security and privacy

[Report a vulnerability privately](https://github.com/inho-team/pitter/security/advisories/new). Keep security reports out of public issues and pull requests. Include the affected feature, version, OS, and steps using disposable data. Describe the boundary crossed: what access did the person start with, what did they gain, and whose data or computer was affected? Omit credentials, pairing codes and private files. Follow up in the private report. There is no published response deadline.

For ordinary bugs, [review the redaction guide](docs/bug-report-redaction.md) before filing a [public report](https://github.com/inho-team/pitter-releases/issues/new?template=bug_report.yml). The [issue chooser](.github/ISSUE_TEMPLATE/config.yml) also links to private reporting.

## Who can act on this computer?

Pitter runs terminals, Git and agents with the permissions of the account that runs them. Treat access to that account, its projects and its backups as access to the work. A program already running as that user can often read the same files. A separate OS account helps isolate work you do not trust.

- The [server](packages/server/src/app/external.ts) listens on `127.0.0.1`. Turning on external access can publish a local listener through a tunnel. Device tokens identify registered clients. Turn off external access when you no longer need it.
- **Pair only devices you trust.** A [paired phone](README.md#connect-another-device) can run commands and delete files without another PIN or passkey prompt. The [remote admin lock](packages/server/src/remote/admin-lock.ts) protects selected settings. Unlocking with a PIN or passkey grants [ten minutes](packages/protocol/src/admin-lock.ts) of admin access. See the [scope decision](https://github.com/inho-team/pitter/issues/706). Revoke a missing device on the server immediately.
- [Computer sync](docs/peer-sync.md) shares records including chats and extracted text across the connected group. Device registrations, keychain entries and mail passwords are excluded. Free text can still contain secrets. Files and running tasks remain on the original computer. [Host forwarding](docs/host-forward.md) can expose a service that would otherwise be reachable only on that computer.
- Review [screen capture and control](docs/app-permissions.md) before granting access. Use database roles to limit writes. Access to a Unity editor bridge can allow project code to run. See [connection permissions](docs/connection-trust.md).

Report access without authorization, a bypass of a stated restriction, or disclosure beyond the intended recipient. Examples include a revoked client still controlling the host or a preview reading a restricted destination. Ordinary actions within granted permissions, a preview contacting its public destination and code already running with the same user's rights do not by themselves demonstrate a bypass. Report flaws confined to a third-party CLI, MCP server, skill or plugin to its maintainer. Report Pitter granting it unintended access here.

## Files and credentials

The [desktop data folder](apps/desktop/src/main.ts) defaults to `~/Library/Application Support/Pitter` on macOS and `%APPDATA%\Pitter` on Windows. Paths beginning with `~` refer to the account running the relevant process. The modes below are Unix permissions. On Windows the desktop app [limits the data folder](packages/daemon/src/private-file.ts) to your account, the system and administrators each time it starts. Check the account permissions on the other folders yourself.

| Location | What Pitter reads or writes |
| --- | --- |
| Data folder | [SQLite storage](packages/server/src/storage/store.ts) sets the folder to 0700 and `pitter.db` to 0600. The database includes [channel messages](packages/server/src/storage/migrations.ts) and [saved records](packages/server/src/storage/repositories.ts). Protect copies as well as the live database. |
| Saved secrets | [Connection storage](packages/server/src/connections/connections-store.ts) uses [sealed credentials](packages/server/src/shared/secret-box.ts). The production macOS [keychain name](apps/desktop/src/old-key.ts) is `Pitter 2`. [Cloudflare tokens](packages/server/src/remote/cloudflare.ts) and [daemon links](packages/server/src/hosts/daemon-links.ts) can still contain plaintext tokens in SQLite. See [#709](https://github.com/inho-team/pitter/issues/709). |
| Push keys | Put operator-supplied APNs and FCM key files in [`push-keys/`](docs/phone-notifications.md) inside the data folder. [Web push](packages/server/src/remote/push.ts) verifies a sealed VAPID private key before replacing a legacy value. Without secure storage a new key stays in memory and a legacy plaintext value may remain. |
| Bot folders | The desktop uses `~/.pitter/bots/<bot-id>/`. [Bot setup](packages/server/src/channels/bot-home.ts) creates directories with 0700 and files such as `MEMORY.md`, `AGENTS.md` and provider instructions with 0600. Bots can change memory. |
| Session history | The [terminal daemon](packages/daemon/src/session-manager.ts) creates a 0700 `sessions` directory under [its data directory](packages/daemon/src/main.ts), normally `krill/daemon-data` under local application data. [Recovery](packages/daemon/src/restore.ts) reads per-session `session.json`. [Transcript lookup](packages/server/src/app/provider-transcripts.ts) also reads matching CLI history in `~/.codex/sessions` and `~/.claude/projects`, or the configured provider homes. Those files follow the CLI's permissions. [Deleting an eligible past session](packages/server/src/app/past-sessions.ts) can remove the original transcript from the CLI's history. |
| Projects and integrations | [The file browser](packages/server/src/connections/local-files.ts) can list the home folder. Commands can read and change the selected project and other paths accessible to the account. [Peer credentials](packages/server/src/remote/peers.ts) are sealed when linking computers. |
| Connected accounts | [GitHub sign-in](docs/github-account.md) uses device activation and stores a sealed profile and tokens when possible. Without secure storage the login lasts for the server process. [Google sign-in](apps/desktop/src/google-auth.ts) reads the OAuth client file you select or configure. With secure storage, the [packaged desktop app](apps/desktop/src/desktop-calendar.ts) saves sealed refresh credentials in `google-calendar.enc` and `google-drive.enc` in its data folder. Otherwise sign-in is temporary. |

### Agent configuration outside the data folder

The [live file watcher](packages/server/src/live/live-files.ts) checks for changes to skill definitions under `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills` and `~/.hermes/skills`. It also watches bot instructions and the app's profiles, prompts and templates.

[Managing MCP entries](packages/server/src/hosts/mcp-files.ts) can read and edit these files in the user's home directory. Save your own copy before editing. Pitter checks the file version, writes a temporary file beside it and renames it over the original. It does not keep a `.bak` copy.

- Claude: `~/.claude.json`
- Codex: `~/.codex/config.toml`
- Cursor: `~/.cursor/mcp.json`
- Droid: `~/.factory/mcp.json`
- Antigravity: `~/.gemini/antigravity/mcp_config.json`
- Grok: `~/.grok/mcp.json`
- Copilot: `~/.copilot/mcp-config.json`

## What leaves the computer?

**Pitter does not automatically upload diagnostics.** [Connection diagnostics](apps/web/src/settings/Privacy.tsx) exports `pitter-diagnostics.json` locally with a version or development marker and connection counts. Review it before sharing. The network requests below serve individual features.

| When | Destination and data | How to stop it |
| --- | --- | --- |
| Desktop update checks | The normal packaged desktop app [schedules checks](apps/desktop/src/updates.ts) once a day, or every 1 or 6 hours if you choose so in settings. A failed check is tried again after 15 minutes, then 1 hour, then 6 hours. Reopening the app does not check again early unless a newer version was already found. It requests the [public release feed](apps/desktop/src/release.ts) at `api.github.com/repos/inho-team/pitter-releases/releases?per_page=100` with user agent `pitter-desktop`. Windows Store builds use Store updates. | Set [Pitter updates](apps/web/src/settings/DesktopPanel.tsx) to **Off**, or start the app with `PITTER_NO_UPDATE_CHECK=1`. Manual checks still contact GitHub. |
| Remote access and sync | [Cloudflare](packages/server/src/remote/cloudflare.ts) or [Tailscale](packages/server/src/remote/tailscale.ts) carries remote connections. Sync sends shared records to linked computers. | Disable the tunnel or sharing service and disconnect peers separately. |
| Notifications | [Native push](packages/server/src/remote/native-push.ts) sends a device token, routing identifiers and a readable preview to Apple or Google. The [default summary](packages/server/src/remote/push-content.ts) can include the repository, branch, PR number and failed check names. FCM uses `oauth2.googleapis.com/token` for authorization. [Web push](packages/server/src/remote/push.ts) sends encrypted data to the subscription endpoint. | Disable push for the device or choose [Minimal](docs/phone-notifications.md#what-apple-and-google-can-see) for all devices. Minimal can still include a bot name. Hiding lock screen previews on one phone does not change what the server sends. |
| Daily trends | [Google Trends RSS](packages/server/src/trends/rss.ts) receives a country code in `trends.google.com/trending/rss?geo=…`. Countries start off. | Turn off each country in [Daily search trends](README.md#daily-search-trends-for-video-research). |
| Chat previews | When enabled, [chat](apps/web/src/agent/AgentPane.tsx) can request a [linked page and preview image](packages/server/src/knowledge/link-preview.ts). The destination receives the request path and query parameters and can see the source IP. | Turn off **Chat link previews**. Opening a link still visits the site. |
| Agent and MCP use | [The catalog](packages/core-runtime/src/mcp-catalog.ts) ships with Pitter. [Configured tools](packages/server/src/hosts/local-mcp.ts) may contact their servers with tool arguments. [OAuth](packages/server/src/hosts/mcp-oauth.ts) contacts the authorization service when connecting. Agent CLIs may send prompts and file context to their providers. | Disable or remove the integration and revoke grants at the provider. Stop the agent to stop its work. Review each CLI's own settings. |
| Google and mail | Connecting Calendar or Drive sends an authorization request to Google and exchanges a code at `oauth2.googleapis.com/token`. [Calendar](packages/server/src/schedule/google-calendar.ts) reads and writes events in your primary calendar. [Drive](packages/connections/src/drive-files.ts) uses the full Drive scope for file operations. [Mail](packages/mail/src/reader.ts) separately authenticates to Gmail or Naver over IMAP with TLS to read messages using the account address and password. | Disconnect each account and revoke Google access or mail app passwords separately. |
| Plugin catalogs | When you [browse online](apps/web/src/settings/plugin-catalog.ts), your browser requests the public repository, revision and catalog file from `raw.githubusercontent.com` without credentials or a referrer. [Loading official suggestions](apps/web/src/settings/plugin-suggestions.ts) also requests the blocklist. Pitter matches file types locally without sending your file names or contents. A [host refresh](packages/server/src/hosts/local-plugins-remote.ts) can also contact `api.github.com` to resolve a revision. | [Browse a local catalog file](apps/web/src/settings/PluginCatalogBrowser.tsx) instead. Skip loading suggestions and refreshing catalogs on the host. |
| GitHub account and reports | [Device sign-in](docs/github-account.md) requests profile details. Viewing devices request avatars. Submitting a public report publishes the reviewed content and GitHub identity. | Disconnect the account. Do not submit content you want kept private. |

See the [documentation index](docs/README.md) for setup and the [security review materials](docs/security-review/) for reviewers.
