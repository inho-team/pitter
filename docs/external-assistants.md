# Connect an external assistant

[Documentation](README.md) · [Work with a bot](README.md#work-with-a-bot)

Ask an assistant you already use to hand work to a Pitter bot. Connect Pickle, Muse or Dots in Settings. For another service, or your own automation, [use a relay](#enable-a-relay).

## Connect Pickle, Muse or Dots

You need [Tailscale](https://tailscale.com/kb/1223/funnel) on the computer that runs Pitter, signed in and with Funnel allowed for that computer.

1. Open **Settings** > **Integrations** > **AI assistants**. Do this on the computer that runs Pitter. Afterwards you can ask from the assistant's own app, on a phone too.
2. Choose the assistant and select **Connect assistant**. A guide opens and takes you through the steps.
3. Turn on **Let connected assistants reach this computer**, then choose the project. The address opens once the assistant is connected.
4. Send Pickle or Muse the message from the guide. When it asks for the key, copy the key from the guide and paste it into the card or form it opens, not into the chat. The key is shown once. If Pickle on the computer does not let you enter it, save it in Pickle on your phone. For Dots, add the address in ChatGPT and enter the code from Pitter.
5. The last step shows when the assistant first reaches Pitter. To see the guide again, select **Show setup steps**.

Then ask the assistant to start a task, check on it or pass on your answer. Pitter does not notify it, so ask when you want news.

- Tasks run with Codex in the project you chose, in read-only mode. Approvals stay in Pitter. An assistant can answer a bot's question but cannot approve anything.
- Each connection sees only the tasks it started.
- One task works in a project folder at a time. Later ones show as `queued` until it finishes. Assistants can have four unfinished tasks on a computer, and a fifth one fails to start.
- **Disconnect** ends access at once. Work that already started stays in Pitter.

The address is `https://<computer>.<tailnet>.ts.net`. Anyone on the internet can reach it, but it serves only sign-in and these task routes. After it opens, it can take about a minute before the address works from outside. Pitter opens it while the switch is on, an assistant is connected and Pitter is running. It uses Tailscale port 443, because Pickle can reach no other port. If anything else uses that port, even only inside your tailnet, Pitter leaves it alone and asks you to move it. Versions up to 0.6.8 used port 10000, so an assistant connected with one of them needs the new address.

| Request | Body | Result |
| --- | --- | --- |
| `POST /v1/tasks` | `request`, optional `title` and `request_id` | Starts a task. Repeating a `request_id` returns the same task. |
| `GET /v1/tasks` | | Lists the 20 latest tasks. |
| `GET /v1/tasks/<task_id>` | | Shows one task, with its `question` when it has one. |
| `POST /v1/tasks/<task_id>/answer` | `answer` | Answers the question that was last read. |
| `POST /mcp` | MCP JSON-RPC | Offers `start_task`, `list_tasks`, `get_task` and `answer_question`. |

Send `Authorization: Bearer <key>` with each request. We have not yet confirmed with real accounts that a Dot can use a custom MCP server.

## Use a relay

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
- GET `/events?cursor=0` returns up to 100 events and the next cursor. Each signed read works once, even across restarts. Reusing it returns HTTP 409. To poll the same cursor again, sign with a fresh timestamp or include a unique nonce in the signed query string. Persist the cursor after processing the page. Ignore repeated or older sequence numbers per task. POST `/ack` with `{"cursor":42}` records receipt. Acknowledgment does not delete history. The SQLite file `external-assistants.db` is kept in the private data folder.
- POST `/answers` with `taskId`, `questionId` and `answer` only for a current clarification. A duplicate, expired or obsolete answer returns HTTP 409. If the reply says the answer was not sent, check the current question and retry with its ID. If delivery is uncertain, check the chat in Pitter before trying again. Clarifications expire after 24 hours. Handle a request without a question ID in Pitter.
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
