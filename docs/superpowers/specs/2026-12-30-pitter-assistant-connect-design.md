# Connect Pickle, Muse and Dots

[Design records](README.md) · [Documentation](../../README.md)

- Date: 2026-12-30
- Status: in progress
- Builds on: issue #206, [external assistants](../../external-assistants.md), [approval rules](2026-12-27-human-approvals.md)

## Goal

A person connects Pickle, Muse or a Dot to Pitter from Settings, then asks that assistant to hand work to a Pitter bot, check on it and answer its questions.

## Why the relay is not enough

The relay on main needs an HMAC signature on every request, a paired device token and a JSON environment variable. No source we read shows any of the three services signing requests. The external listener is also reachable only inside the tailnet or behind Cloudflare Access, while these assistants run in their vendors' clouds.

## Facts

| Service | What it can do | Source |
| --- | --- | --- |
| Pickle | Stores a secret and puts it into commands it runs. A secret limited to specific sites is typed only into web pages, so that limit must stay off here. No setting to add an MCP server was found | Official help, "save-secret" |
| Muse | Creates a custom connector on request from a service's API details and keeps the credentials in its own store. Meta does not review it. MCP is not mentioned | Official help, "How Muse works with Connectors" |
| Dots | ChatGPT accepts custom remote MCP servers with OAuth 2.1 and PKCE, or no authentication. It cannot present custom API keys. The Dots page does not say whether a Dot can use such a server | Official OpenAI developer docs |

Unverified until tried with real accounts: that a Dot can use a custom MCP server. Tried on 2027-01-01: Pickle can connect to port 443 but not to 8443 or 10000. No official way to push a message into any of the three was found, so they read progress by asking.

## Decisions

1. **One record per connection.** `AssistantConnection` has `id` (a valid `ExternalAssistantId`), `service` (`pickle`, `muse`, `dots`), `name`, `hostId`, `worktreeId`, `createdAt`, `lastUsedAt`. A table keyed by service gives its credential kind (`key` or `oauth`). The rest of the code reads that table and does not branch on service names.
2. **Credentials.** Pickle and Muse get a random 256-bit key, shown once. Only its SHA-256 hash is stored. Dots uses OAuth: the authorization page asks for a one-time code shown in Pitter (`OneTimeCodes`), so nobody can approve access without the app. Tokens are stored as hashes and belong to one connection.
3. **A separate door.** A dedicated listener on 127.0.0.1 (default port 47804, 0 for a free port) serves only the routes below. It never mounts the app API, the screen, peers or WebSockets. It is open only while the switch is on and a connection exists.
4. **Public address.** `tailscale funnel` publishes that listener on HTTPS port 443. Funnel allows only 443, 8443 and 10000, and Pickle can reach only the first. If another entry holds 443, refuse and say so. Funnel opens a whole port, so sharing it would publish the other entry too. An entry that an earlier version left on 10000 is removed. Never change an entry Pitter did not create. Pitter remembers where its own entry points and treats an entry that points anywhere else as someone else's. The entry is removed when Pitter closes, so the address never leads to another program that takes the local port. Turning it on is an explicit choice by the user, and the screen says the address is reachable from the internet.
5. **Tools a model can call.** The envelope on main needs a UUID, a timestamp and a reply target. The new tools fill these in: `start_task {request, title?, request_id?}`, `get_task {task_id}`, `list_tasks {}`, `answer_question {task_id, answer}`. The same four actions are available as JSON over HTTP for Pickle and Muse. Both call one set of functions over `AssistantService`. Tasks follow the existing limits: one at a time in a project folder, and four unfinished tasks for all assistants on a computer.
6. **Permissions do not grow.** The worker is told to review in read-only mode, as with the relay, so an assistant can ask for reading and analysis but not for edits. Tasks still go through `AssistantService` and `CliTasks` with permission mode `ask`, and remote text stays untrusted data. An answer never resolves an approval. A connection sees only its own tasks.
7. **The relay stays as it is.** Existing environment configurations keep working.

## Routes on the door

- `POST /mcp`: stateless MCP, Bearer. A 401 carries `WWW-Authenticate` with the resource metadata URL. Other methods get 405, which tells an MCP client that there is no event stream.
- `POST /v1/tasks`, `GET /v1/tasks`, `GET /v1/tasks/:id`, `POST /v1/tasks/:id/answer`: Bearer.
- `GET /.well-known/oauth-protected-resource` (and its `/mcp` form), `GET /.well-known/oauth-authorization-server`, `POST /oauth/register`, `GET` and `POST /oauth/authorize`, `POST /oauth/token`.

OAuth accepts only S256 PKCE, exact registered HTTPS redirect addresses and this resource. Authorization codes work once and briefly. Refresh tokens rotate, and reuse of an old one revokes the grant. A connection has one sign-in at a time, and approving again replaces the earlier one. Registrations are bounded in number and expire if unused. The consent page names the host that will receive access.

Every route has a body limit, the shared HTTP timeouts, `Cache-Control: no-store` and a limit on failed attempts. Credentials never appear in logs, errors or addresses.

A right credential passes even after a sender used up its failed attempts, because assistants of one vendor may share an address.

An answer goes to the question the assistant last read. If the bot has asked something else since, the answer is refused and the new question is returned.

Disconnecting deletes the credentials at once and refuses later requests. Work already started stays visible in Pitter.

## Screen

Settings gets one place to connect an assistant: choose the service, choose the project, copy what the service needs, see when it was last used, disconnect. The text to copy tells the assistant how to call Pitter and never contains the key itself, because Pickle and Muse both take secrets through their own secure entry. Assistants are connected on the computer, so the phone screens leave this out. People use the assistant's own app on a phone. The admin lock still guards the routes for remote devices. Managing connections is for the user only, so the CLI parity entries say `user`.

## Order of work

1. Connection store, key check and the four actions, with contract tests.
2. The door and Funnel publishing, tested with a fake Tailscale.
3. OAuth for Dots, tested end to end with a scripted client.
4. Settings screen, locales, documentation.

Trying it with real accounts needs the user, because it opens a public address and signs in to their services.
