# Connect an external assistant

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

Use a relay to pass requests from an external assistant to Pitter. Adapters are off by default. See the [approval rules](superpowers/specs/2026-12-27-human-approvals.md) for decisions that require the app. Use a trusted relay that holds the paired device credential. Never give this credential to a model or an untrusted mini-app. A paired device has access to other Pitter APIs. Keep the HMAC key separate from the device credential.

## Enable a relay

Set `PITTER_EXTERNAL_ASSISTANTS` to a JSON array in the server environment. Replace both IDs with exact IDs from Pitter and set `RELAY_SIGNING_KEY` to a unique random secret of at least 32 characters. Restart Pitter and enable external access. An invalid configuration disables the adapters. Removing the variable disables all adapters on restart.

```json
[
  {
    "id": "relay",
    "enabled": true,
    "hostId": "host-id",
    "worktreeId": "worktree-id",
    "secretEnv": "RELAY_SIGNING_KEY"
  }
]
```

An ID owns its task history. Give every integration and trust domain a distinct ID. Never reassign an ID to a different account, workspace or channel. Keep the server environment out of worker shells. Choose a dedicated workspace and a Codex agent with restricted permissions.

## Requests

Use HTTPS on the paired external listener, including any configured Cloudflare Access headers. The desktop session token does not work here. Send `Authorization: Bearer <paired device token>`, `X-Pitter-Timestamp` (Unix milliseconds within five minutes), and `X-Pitter-Signature` (lowercase hex). Sign every request, including reads. This Node snippet signs the exact UTF-8 request, with an empty body for GET.

```js
import { createHmac } from 'node:crypto'
const timestamp = String(Date.now())
const signature = createHmac('sha256', process.env.RELAY_SIGNING_KEY)
  .update([timestamp, method, pathnameWithQuery, body].join('\n'))
  .digest('hex')
```

All paths below are relative to `/api/external-assistants/relay`. Replace the last segment with the configured ID. POST bodies are JSON, limited to 256 KiB. The exact envelopes are exported from `packages/protocol/src/external-assistant.ts`.

- POST `/tasks` with a fresh UUID. Retry the same task with the same ID to read its latest event. The adapter ID and UUID together identify one execution. A sample body follows.
- GET `/events?cursor=0` returns up to 100 events and the next cursor. Persist the cursor after processing the page. Ignore repeated or older sequence numbers per task. POST `/ack` with `{"cursor":42}` records receipt. Acknowledgment does not delete history. The SQLite file `external-assistants.db` is kept in the private data folder.
- POST `/answers` with `taskId`, `questionId` and `answer` only for a current clarification. A duplicate, expired or obsolete answer returns HTTP 409. Clarifications expire after 24 hours. Handle a request without a question ID in Pitter.
- POST `/mcp` supports stateless MCP JSON-RPC initialization, tool discovery and calls. Sign each request in the relay. Use `pitter_task_start` with a task, `pitter_task_status` with `{taskId}`, and `pitter_task_answer` with an answer. The first text content item contains JSON. No SSE subscription is needed.

```json
{
  "id": "fb2e3903-5123-46c8-8d5b-6f50769007dc",
  "source": "relay",
  "externalRef": {},
  "title": "Review the tests",
  "brief": "Which cases cover empty input?",
  "replyTarget": { "kind": "poll", "ref": "inbox" },
  "createdAt": 1798761600000
}
```

The server pins the host and worktree. The relay never fetches a reply URL. Pitter creates a tracking ticket and dispatches through CliTasks. The worker gets untrusted JSON with read-only instructions and permission mode `ask`, including for `auto-readonly`. An answer supplies data only. It cannot resolve an agent approval. The agent and its sandbox enforce tool permissions. Filtering common token patterns cannot guarantee removal of arbitrary private data.

## Slack threads

Use another entry with its own ID and HMAC key and add `"slack": {"channel":"C1234567890","tokenEnv":"SLACK_BOT_TOKEN"}`. Give the bot permission to post to that channel. A trusted bridge validates Slack events, filters bot echoes, checks authorized senders and submits signed tasks using the channel ID as `externalRef.conversationId` and the root message timestamp as `externalRef.threadId`. Persist one task UUID per thread. Forward clarifications through the signed answers endpoint. Pitter sends plain text to Slack's fixed `chat.postMessage` URL without redirects. Delivery retries use exponential backoff up to five minutes. A lost response can cause a duplicate with the same task ID and sequence number.

## Add an adapter

Implement `ExternalAssistantAdapter` under `packages/server/src/external-assistants/adapters/<id>/` using a documented provider API. Declare push or polling capabilities, validate the source, and use a fixed outbound host. Pollers return a cursor only after a complete batch. Add the opt-in factory and credential references in `registry.ts`. Run the shared contract in `packages/server/test/external-assistant-contract.ts` plus provider-specific transport tests with mocked network calls. Services without a supported API can use the signed relay.
