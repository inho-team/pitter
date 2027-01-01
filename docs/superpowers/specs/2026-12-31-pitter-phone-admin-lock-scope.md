# Phone admin lock and remote execution

## Approved policy

The [decision on #706](https://github.com/inho-team/pitter/issues/706#issuecomment-8274762845) preserves the permissions of existing registrations. Each new phone starts restricted. Only the server computer can change that setting. In the registered phones list, select **Require unlock to run** to restrict a phone. Configure an admin PIN on the computer before trying to unlock from the phone.

A restricted phone needs its own ten-minute admin grant for terminal input and paste, execution approvals, and manual workflow starts and transitions. The server checks queued input again at dispatch. Unlocking again does not authorize old input. Review the current request and explicitly retry a blocked approval. Viewing, preview, denial, practice approvals and whole-run cancellation remain available subject to existing rules. Production SSH and local-only approvals keep their additional checks. Scheduled and automatic triggers are unchanged.

This profile does not provide read-only access. File edits, general bot messages, screen controls and workflow configuration retain their separate policies. Revoke a lost phone on the server computer.

## Original investigation from [#938](https://github.com/inho-team/pitter/pull/938)

The following notes describe the baseline before that decision. The tests now also exercise the restricted profile.

## What a locked phone can do

A locked phone here is a registered device with valid authentication and no current server admin unlock. The [mobile app lock](2026-12-23-pitter-mobile-app-design.md) and [notification verification](../../phone-notifications.md) protect client interactions. Neither gives the server an admin grant.

The [remote parity decision](2026-12-20-krill-remote-parity-design.md) deliberately left ordinary work, including terminal use and file edits, available after pairing. A lost phone still needs to be revoked on the computer. The [connections design](2026-12-25-pitter-connections-design.md) adds protection for production access. Two details matter for SSH. The server checks the entire jump chain and a terminal grant can outlast the admin unlock.

### Terminal input

In [server source](../../../packages/server/src), `app/external.ts` authenticates the device. `remote/admin-lock.ts` checks a separate device-bound, expiring token. A successful work request does not imply an unlock.

- In `app/ws.ts`, only SSH IDs reach the terminal grant check. Ordinary input can reach the host. In `app/viewer-control.ts`, observers cannot type and validated automatic replies follow separate input ownership rules.
- Non-production SSH needs no terminal grant. For a production target or hop, `connections/connection-routes.ts` requires an unlock to open the terminal. An unlocked list can grant the device access to **all listed terminals**. A phone without a grant cannot attach or type just by knowing the ID.
- `connections/ssh-terminals.ts` checks membership on WebSocket messages without rechecking admin expiry. Terminal end clears the grant. A blanket lock before dispatch would also affect attachment and viewing.

### Approval decisions

`shared/approvals.ts` keeps local-only requests off the phone. A phone can preview eligible requests and approve or deny without a separate admin unlock. The server checks pending state, a per-device token, digest, expiry and continuing device authorization. Approval rechecks the content before consuming the request. Preserve those checks even after an unlock.

### Workflow execution

`app/http.ts` mounts `workflows/workflow-routes.ts` without an admin guard. A phone can start a manual run and choose a valid option. The run and decide endpoints call different runner methods. Even an option named Approve is separate from the approval inbox. Guarding only manual start leaves other paths through DAG planning and actions, edits and enabling triggers.

## Decision requested

Prefer a restricted profile assigned on the computer. This lets an owner limit a shared phone while preserving interactive work on trusted phones. A universal gate would also cover a lost trusted phone, at the cost of interrupting existing terminals and notification actions. Keeping today's policy leaves every paired phone capable of running commands.

For a restricted phone, require a live server grant for the following actions.

- Gate typing and paste on ordinary and SSH terminals. Preserve existing production checks, permitted viewing and validated protocol replies. Recheck queued input before dispatch. Drop stale input and require explicit retry.
- Gate execution-bearing approval. Keep preview, denial and inert practice available. If quick approval needs an unlock, reopen the current preview and ask again. Never replay a notification decision silently.
- Gate manual start and transitions that can resume work. Keep cancellation available. Determine effects from the workflow, never from an option label.

Before implementation, approve defaults for new and existing devices, who can change profiles, grant duration, viewing after expiry and treatment of scheduled runs. Bind grants to device and action and invalidate them on revocation. Review equivalent paths through file changes, bot commands and screen control before promising read-only access. Preserve stricter local-only rules.

## Isolated evidence

Run from the repository root with prepared dependencies.

```sh
pnpm --filter @pitter/server test phone-lock-scope ssh-terminals approval-phone practice-approval --maxWorkers=2
```

- `phone-lock-scope.test.ts` sets a fixture PIN and verifies that adding a host is locked. The same paired identity can send a marker to fake Orca. A separate locked fixture starts a workflow with only a human check, rejects an invalid option and completes on a valid choice without an agent call.
- `ssh-terminals.test.ts` covers a fake SSH server, locked production access, production hops and attachment after an unlocked list.
- `practice-approval.test.ts` rejects a second device's use of the first device's token and rejects reuse after success. `approval-phone.test.ts` covers a simulated agent request, changed content and single execution.

Grant survival after admin expiry is a code observation. These cases do not simulate expiry on an attached production terminal, a physical phone, biometric prompts or operating-system input. Before changing policy, test expiry, revocation, reconnect, queued input, device isolation and notification retries for each approved profile.
