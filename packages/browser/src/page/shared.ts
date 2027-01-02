import type { BrowserPick, BrowserReceipt } from '@pitter/protocol'
import { ActionError } from '../errors.js'
import { type FrameRef } from '../frames.js'
import { type Operator } from '../remote.js'

export type Ref = FrameRef & { node: number }
export type Point = { x: number; y: number }
export type ActionResult = { receipt: BrowserReceipt; /** Where it last clicked. */ point?: Point }
export type Run = {
  signal: AbortSignal
  deadline: number
  notes: string[]
  point?: Point
  /** Why the last finished check could not act yet. Reported if time runs out during the next check. */
  why?: ActionError | undefined
}
export type Dialog = { type: string; message: string }
export type AttachOptions = {
  /** Who is in control at first (the user, for a new window in a space the user took over). */
  who?: Operator
  /** Asks the user about a dialog that opens while the user is in control. If it ends without an answer, undefined, and the dialog stays. */
  onDialog?: (d: Dialog) => Promise<boolean | undefined>
  /** Lets a dropdown, date picker and so on that was tapped on a remote screen be answered on that screen. undefined if canceled. */
  onPick?: (p: BrowserPick) => Promise<string | number[] | undefined>
  /** Where the agent is about to act. The action waits until the cursor on the watching screen gets there. */
  onAim?: (p: { x: number; y: number; press: boolean }) => Promise<void> | undefined
  /**
   * The page asked for a file while a remote screen is in control. Returns the paths of the files to put in. undefined if canceled.
   * Requests that are not from a file field (File System API) cannot be filled, so they have no multiple.
   */
  onFile?: (p: { multiple?: boolean }) => Promise<string[] | undefined>
}
export type Problem = { error?: string; by?: string; use?: string; options?: string[] }

export const ACTION_MS = 10_000
export const LOAD_MS = 30_000
export const EVALUATE_MS = 5000
export const MEASURE_MS = 30_000
export const SNAPSHOT_MAX = 12_000
export const RESULT_MAX = 200_000
export const FULL_HEIGHT_MAX = 10_000
/** Keeps a frozen page from blocking a change of control. */
export const CONTROL_MS = 3000
export const WORLD = 'krill'

export const NO_SHOT = /Unable to capture/
export const SHOT_TRIES = 4

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** This element or document is gone. If it was found by name, look for it again. */
export class Gone extends Error {}
export class DialogOpened extends Error {}
export const GONE =
  /No node|not find node|does not belong|Cannot find context|not found|detached|No frame|Session with given id|navigated|context was destroyed/i

export const stale = () =>
  new ActionError('stale_ref', 'The page changed, so this ref cannot be used. Read it again with snapshot.')

/** If time ran out, the reason the last check found says more than the timeout. */
export const explained = (run: Run, e: unknown) =>
  run.why && e instanceof ActionError && e.code === 'timeout'
    ? new ActionError(run.why.code, run.why.message, { cause: e })
    : e
