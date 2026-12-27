# Pitter debugging

Use this when the failure is clear but the cause is uncertain.
For the evidence required under Bug fix, see `pitter skills get pitter-work`.

## Set the limits

Agree on the affected behavior, permitted environment and time budget.
Start with local fixtures. Keep customer records out of test cases.
Never include secrets in commands, logs, screenshots or reports.
Replace private paths and identifiers with synthetic equivalents.
Do not delete data, deploy or send anything externally without user approval.
If the only reproduction requires one of these actions, stop at that boundary.

## Capture a failure someone else can repeat

Write one command that starts from a known state.
Include the working directory, revision and relevant runtime version separately.
For an interactive failure, name the starting screen and shortest sequence of inputs.
Record the first visible divergence, including the exit status if relevant.

Example for a project with a tab restore test:

```text
Command: pnpm exec vitest run test/restore.test.ts -t "two tabs"
Given: Two tabs have the same title and different IDs.
Expected: Both IDs survive a save and restart.
Actual: Only the second ID returns.
```

Reduce the fixture until removing another element changes the symptom.
Keep a nearby passing case. Here, try two distinct titles.
If the failure is intermittent, count failures and attempts under identical conditions.
Record seed, event order and clock source where relevant.
A single clean run cannot establish that a race is gone.

## Keep the test red before editing the implementation

Look for a focused test that already demonstrates the failure.
Otherwise add one assertion at the boundary the user observes.
In the example, compare the restored IDs with both input IDs.
A count alone would also pass if one tab appeared twice.

Run that test on the unchanged implementation.
Quote the mismatched value or failing assertion in a short note.
If setup fails, repair the harness first and rerun the baseline.
When an automated test would need a fragile replica of the environment,
keep a minimal reproduction script or a repeatable manual sequence instead.
Preserve the same input and assertion for the final run.

## Rank explanations

Trace one item across the shortest path from input to output.
For each boundary, ask what must already be true for the loss to occur.
Rank candidates by evidence and how cheaply one observation separates them.
Write a prediction that could prove each candidate wrong.

| Rank | Possible cause | Prediction | Evidence against |
| --- | --- | --- | --- |
| 1 | Saving uses titles as keys | The saved snapshot contains one ID | Both IDs are stored |
| 2 | Loading merges equal titles | Two saved IDs become one in memory | Both survive loading |
| 3 | Rendering hides a tab | State has two IDs but only one row appears | State already lost an ID |

Choose a stopping point now. Unless the assignment sets a tighter limit,
pause after three experiments without narrowing the cause or at the time limit,
whichever comes first.

## Run one experiment per hypothesis

1. State the predicted observation before running anything.
2. Hold the revision, fixture and environment constant.
3. Change one variable or inspect one boundary with a read-only probe.
4. Compare the observation with the prediction and the passing control.
5. Record one line. Remove your temporary probe before the next trial.

```text
Note: H1 | inspect saved IDs | predicted one | found two | rule out saving
Note: H2 | inspect loaded IDs | predicted one | found one | inspect loader key
```

Use counts or synthetic labels when recording observations.
A probe can change timing. Repeat without it if the failure disappears.
If the outcome fits several explanations, mark it inconclusive.
Pick the next test that separates those explanations.
Avoid stacking speculative changes between runs.

## Prove the mechanism

Find the earliest point where correct input becomes incorrect output.
Read the operation at that point and explain the violated invariant.
For example, indexing records by title overwrites the first equal title.
Verify that changing just the second title preserves both records.
Restore the duplicate title and check that the loss returns.
Check whether stable IDs are actually unique before using them as keys.

Do not hide the symptom with a longer timeout, blanket catch or silent retry.
If a timeout itself violates a documented contract, test that contract directly.
Keep the fix within the assigned scope. Preserve unrelated edits.

## Verify and report

Run the original failing check with the same fixture after the fix.
Run the passing control and one adjacent case, such as reordered tabs.
For a flaky case, repeat the baseline trial count and report both rates.
Run the relevant suite and then the full project checks when authorized.
Record any skipped checks and explain what remains uncertain.
Inspect the diff for temporary instrumentation and unexpected file changes.

Report the trigger, first incorrect operation and user-visible consequence.
Include the before and after evidence, exact commands and remaining risk.
Keep a regression test that would fail if the operation returned.

## After the fix: keep the cues

After two false leads or another difficult diagnosis, follow After a hard bug in `pitter-work` once the fix passes.
Use the experiment `Note:` lines to identify the cue, pitfall and strategy for each difficult choice.
Include the resulting lesson in the existing report without adding a separate log.

## When the budget expires

Stop experimenting and send the requester a short decision record:

- Which symptom reproduced, and how often?
- Which hypotheses did the observations eliminate?
- Which explanations still fit the facts?
- What single observation would separate them next?
- What time, access or decision would that observation require?

If the cause remains unknown, label it unresolved.
Resume only when the next step fits the agreed budget and permissions.
