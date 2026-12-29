# CLI coverage targets

The CLI maintainers own the proposed targets below. Review the remaining count with the parity tests each quarter. The first two local queries require a device ID and reuse the same filters as the app.

## Q1 2027: P2

Start with branch lookup and merged candidates. Keep changes to permissions, deletion and execution behind their existing approval checks.

- [ ] `DELETE /api/v1/tickets/:id`
- [x] `GET /api/v1/hosts/:id/worktrees/merged`
- [x] `GET /api/v1/hosts/:id/worktrees/refs`
- [ ] `GET /api/v1/hosts/:id/worktrees/removal`
- [ ] `POST /api/v1/hosts/:id/worktrees`
- [ ] `POST /api/v1/hosts/:id/worktrees/pin`
- [ ] `POST /api/v1/hosts/:id/worktrees/remove`
- [ ] `WS agent.answer`
- [ ] `WS agent.assistant`
- [ ] `WS agent.commands`
- [ ] `WS agent.create`
- [ ] `WS agent.forkTerminal`
- [ ] `WS agent.launchTerminal`
- [ ] `WS agent.options`
- [ ] `WS agent.queue`
- [ ] `WS agent.setOption`
- [ ] `WS agent.skills`
- [ ] `WS agent.startTerminal`
- [ ] `WS agent.terminal`

## Q2 2027: P3

Start with read-only queries, then cover changes with explicit target IDs, conflict tests and approval checks.

- [ ] `DELETE /api/v1/members/:id`
- [ ] `DELETE /api/v1/teams/:id`
- [ ] `DELETE /api/v1/workflows/:id`
- [ ] `GET /api/v1/channels`
- [ ] `GET /api/v1/channels/skills`
- [ ] `GET /api/v1/schedule`
- [ ] `GET /api/v1/teams`
- [ ] `GET /api/v1/workflows`
- [ ] `PATCH /api/v1/assistant`
- [ ] `PATCH /api/v1/members/:id`
- [ ] `PATCH /api/v1/teams/:id`
- [ ] `POST /api/v1/assistant/new`
- [ ] `POST /api/v1/channels`
- [ ] `POST /api/v1/channels/draft`
- [ ] `POST /api/v1/members`
- [ ] `POST /api/v1/runs/:id/cancel`
- [ ] `POST /api/v1/schedule`
- [ ] `POST /api/v1/teams`
- [ ] `POST /api/v1/workflows/:id/dag`
- [ ] `POST /api/v1/workflows/:id/on`
- [ ] `POST /api/v1/workflows/:id/run`
- [ ] `POST /api/v1/workflows/ensure`
- [ ] `PUT /api/v1/workflows/:id`

## P5 review

Review P5 alongside each quarterly milestone. Use `user` only for a decision reserved to a person, such as granting access or entering a secret. Use `screen` only for a visual interaction with no independent action or data result. Record the reason in the table. Keep difficult or unimplemented operations as `todo`. Count a command only after its help, behavior and tests agree.
