# Pitter hyperplan

Use this before committing time or resources to a costly change.
Challenge the proposal while alternatives are still cheap to explore.
The output is a draft for the existing `pitter plan` workflow.
Stay read-only while planning. Do not edit files, start workers or approve a plan.

## State what would count as success

Write one sentence describing who needs what observable outcome.
Name the current behavior and the smallest example that demonstrates the gap.
Ask which behavior must remain identical and who can decide tradeoffs.
Preserve the user's decisions verbatim. Separate them from your assumptions.
List paths and systems that must remain untouched.

Turn each acceptance condition into an observation:

- What starting state can a reviewer reproduce?
- What action does the user take?
- What result is visible, and how can it be measured?
- Which neighboring case must still work?
- What result would disprove the proposed change?

Example goal: an interrupted export leaves the last complete report readable.
A passing test can compare the previous bytes after an injected write failure.
A second test must show that a successful export replaces the report.

## Compare at least two options

Always include the least-effort viable approach.
If doing nothing is safe, record its ongoing cost as a baseline.
Apply the same acceptance conditions and failure scenarios to each option.

| Option | Benefit | Cost | Reason to reject |
| --- | --- | --- | --- |
| Reuse a local safe-write helper | Small change at one call site | Verify helper guarantees | It removes the old file first |
| Stage each export beside its target | Explicit control over replacement | More file handling and cleanup tests | Target filesystem lacks required behavior |

Identify the cheapest read-only observation that could change the choice.
For example, inspect how the helper handles a failed replacement.
If neither option meets a hard requirement, stop and surface the conflict.

## Try to break the preferred option

Argue the strongest case against the draft.
For each objection, name the affected user and concrete failure.
Distinguish evidence from conjecture. Cite a path or issue when available.

### Hidden assumptions

What claim about input, permissions or platform has no supporting evidence?
Would the same plan work on a different filesystem or with an existing target?
Name the smallest probe that could falsify the claim.

### Failure modes

Trace interruption before, during and after the irreversible operation.
Consider retries, simultaneous writers and partially completed steps.
Describe what remains visible and whether a retry can make matters worse.

### Cost and time

Estimate engineering time, worker count, repeated checks and token budget.
Include the cost of reading large artifacts and repeating failed reviews.
Give ranges and their assumptions. Identify a spending or elapsed-time limit.

### Reversal

List changes a code revert cannot undo, including lost data or sent messages.
Who can restore the prior state, from what source and within what time?
If recovery is uncertain, require a reversible trial or block execution.

### Other work

Check open issues and active changes within authorized access.
Look for overlapping ownership, a competing migration or duplicate work.
Record coordination needs. Mark inaccessible issue lists as unchecked.

### Security and privacy

Trace sensitive content through temporary files, logs and external services.
Check permissions at creation and after replacement.
Keep secrets out of the plan and reserve external actions for explicit consent.

## Answer each objection

Use one row per objection. Include a decision and its justification.

| Objection | Disposition | Owner and evidence |
| --- | --- | --- |
| A failed write truncates the report | Mitigate before release | Implementer tests preserved bytes |
| Network storage guarantees are unknown | Defer that target | Owner confirms supported storage before expansion |
| Another team owns cloud sync | Outside local scope | Requester confirms sync remains unchanged |

A deferred risk that blocks acceptance must block the plan too.
State a stop condition before choosing the final scope.
For example, reject the helper if failure can alter the previous report.
Reopen the options if scope, cost or recovery exceeds the agreed limit.

## Return a runnable draft

Give the user the full Markdown below, adapted to the actual repository.
The heading supplies `title`. The four fields supply `goal`, `scope`, `user`
and `checks`. Numbered checkboxes under TODOs supply `steps`.
List repository-relative files or directories ending in a slash.
Put each command in backticks and ensure it works in the worker's folder.
Each step needs a measurable criterion and any prerequisite IDs.
Keep intermediate steps independently checkable.

```markdown
# Preserve the last complete report
- Goal: Keep the previous report readable after a failed export
- Scope: src/export.ts, test/export.test.ts
- User: Keep the existing report format
- Checks: `pnpm exec vitest run test/export.test.ts`

## TODOs
- [ ] 1. Use the verified safe writer in src/export.ts - Successful exports retain the existing format
- [ ] 2. Inject a write failure in test/export.test.ts - Previous bytes remain unchanged (depends: 1)
```

## Hand off for review

Keep the risk record alongside the response, outside the plan block.
The user or authorized plan author saves the accepted draft at
`.pitter/plans/safe-export.md` in the repository root on the Pitter computer.
Use the actual slug in place of `safe-export` throughout.

1. Validate with `pitter plan check safe-export` and show the entire saved version.
2. When authorized, `pitter plan review safe-export` requests a separate review.
   Resolve findings and repeat review before requesting approval.
3. Only the user runs `pitter plan approve safe-export` interactively.
   Never enter their confirmation. Any edit invalidates approval.
4. After approval and a request to execute, the orchestrator can use
   `pitter plan run safe-export --new export`. See `pitter skills get pitter-team`.

If work has already begun, use a new slug for a revised plan.
End the planning response with the outstanding decision and any blocked checks.
