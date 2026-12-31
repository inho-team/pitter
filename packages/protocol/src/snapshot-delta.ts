import type { Ticket } from './ticket.js'
import type { ReviewNote } from './review.js'
import type { Workflow, WorkflowRun } from './workflow.js'

// A pair refers to a contiguous [offset, count] in the preceding array. The first
// full snapshot on each socket is version zero. Each stream advances independently.
export type RowPatch<T> = (T | [number, number])[]
export type SnapshotDelta = { v: 1; type: 'snapshot.delta'; version: number } & (
  | { stream: 'tickets.changed'; tickets: RowPatch<Ticket> }
  | { stream: 'notes.changed'; notes: RowPatch<ReviewNote> }
  | { stream: 'workflows.changed'; workflows: RowPatch<Workflow>; runs: RowPatch<WorkflowRun> }
)
