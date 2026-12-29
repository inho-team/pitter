import type { Terminal } from '@xterm/xterm'

export const TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER = 1
export const TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER_MIN = 1
export const TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER_MAX = 10

type WheelSample = Pick<WheelEvent, 'deltaY'> &
  Partial<Pick<WheelEvent, 'timeStamp' | 'deltaMode'>> & {
    wheelDelta?: number
    wheelDeltaY?: number
  }

export type TerminalTuiMouseWheelDistanceState = {
  pendingDirection: 0 | 1 | -1
  pendingRows: number
  continuousGestureAt: number | null
  lastInputAt: number | null
  lastDistanceRows: number | null
  fastStreak: number
}

export function createTerminalTuiMouseWheelDistanceState(): TerminalTuiMouseWheelDistanceState {
  return {
    continuousGestureAt: null,
    fastStreak: 0,
    lastDistanceRows: null,
    lastInputAt: null,
    pendingDirection: 0,
    pendingRows: 0,
  }
}

export function resolveTerminalWheelDirection({ deltaY }: Pick<WheelEvent, 'deltaY'>) {
  return deltaY < 0 ? -1 : 1
}

export function normalizeTerminalTuiMouseWheelMultiplier(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER
  return Math.min(
    TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER_MAX,
    Math.max(TERMINAL_TUI_MOUSE_WHEEL_MULTIPLIER_MIN, Math.round(value)),
  )
}

function wheelSteps(state: TerminalTuiMouseWheelDistanceState, rows: number, now: number | null) {
  const elapsed = now === null || state.lastInputAt === null ? Infinity : now - state.lastInputAt
  const sustained = elapsed >= 0 && elapsed <= 45 && rows >= (state.lastDistanceRows ?? Infinity) * 0.85
  state.fastStreak = sustained ? Math.min(4, state.fastStreak + 1) : 0
  state.lastInputAt = now
  state.lastDistanceRows = now === null ? null : rows
  state.continuousGestureAt = null
  // At 16 ms or faster each consecutive notch adds 3/4 of a step. Fade to zero over 29 ms.
  const speed = Math.max(0, Math.min(1, (45 - elapsed) / 29))
  return Math.min(6, 1 + 1.6 * Math.log2(rows)) + state.fastStreak * 0.75 * speed
}

export function resolveTerminalTuiMouseWheelReportCount(
  sample: WheelSample,
  multiplier: number,
  state: TerminalTuiMouseWheelDistanceState,
  metrics: { cellHeight?: number; rows?: number } = {},
) {
  const direction = resolveTerminalWheelDirection(sample)
  if (direction !== state.pendingDirection) {
    state.pendingDirection = direction
    state.pendingRows = 0
    state.lastInputAt = null
  }
  const units = sample.deltaMode ?? 0
  const distance = Math.abs(sample.deltaY)
  const height = metrics.cellHeight && metrics.cellHeight > 0 ? metrics.cellHeight : 16
  const legacyDelta = Math.abs(sample.wheelDeltaY ?? sample.wheelDelta ?? 0)
  const now = sample.timeStamp ?? null
  // Browsers can report a legacy notch value in the middle of a pixel gesture.
  const age = now !== null && state.continuousGestureAt !== null ? now - state.continuousGestureAt : Infinity
  const pixelRatio = Math.abs(distance - legacyDelta) <= 3 || Math.abs(3 * distance - legacyDelta) <= 3
  if (units === 0 && (legacyDelta < 100 || (age >= 0 && age <= 300 && pixelRatio))) {
    // Trackpad pixels already encode acceleration. Carry the sub-row remainder between frames.
    state.continuousGestureAt = now
    state.lastInputAt = state.lastDistanceRows = null
    state.fastStreak = 0
    state.pendingRows += distance / height
  } else {
    const scale = units === 1 ? 1 : units === 2 ? metrics.rows || 1 : 1 / height
    const rows = Math.max(1, distance * scale, legacyDelta / 120)
    state.pendingRows += wheelSteps(state, rows, now) * normalizeTerminalTuiMouseWheelMultiplier(multiplier)
  }
  const count = Math.floor(state.pendingRows)
  state.pendingRows -= count
  return count
}

type WheelPane = Pick<Terminal, 'element' | 'rows' | 'attachCustomWheelEventHandler'> & {
  modes: Pick<Terminal['modes'], 'mouseTrackingMode'>
}
export function shouldMultiplyTerminalMouseWheel(event: WheelEvent, element: HTMLElement | null | undefined) {
  return Boolean(element?.classList.contains('enable-mouse-events') && !event.shiftKey && event.deltaY)
}

export function attachTerminalMouseWheelMultiplier(
  terminal: WheelPane,
  options: { getTuiMouseWheelMultiplier?: () => number | undefined } = {},
) {
  const replay = new WeakSet<WheelEvent>()
  let target: { element: HTMLElement; distance: TerminalTuiMouseWheelDistanceState } | undefined
  terminal.attachCustomWheelEventHandler((event) => {
    if (replay.has(event)) return true
    const element = terminal.element
    if (!element || terminal.modes.mouseTrackingMode === 'none' || !shouldMultiplyTerminalMouseWheel(event, element)) {
      target = undefined
      return true
    }
    if (target?.element !== element) target = { element, distance: createTerminalTuiMouseWheelDistanceState() }
    const cellHeight = element.querySelector('.xterm-screen')?.getBoundingClientRect().height
    const count = resolveTerminalTuiMouseWheelReportCount(
      event,
      options.getTuiMouseWheelMultiplier?.() ?? 1,
      target.distance,
      { rows: terminal.rows, cellHeight: (cellHeight ?? 0) / terminal.rows },
    )
    if (count)
      queueMicrotask(() => {
        if (terminal.element !== element) return
        for (let step = 0; step < count; step++) {
          const line = new WheelEvent(event.type, {
            bubbles: event.bubbles,
            cancelable: event.cancelable,
            composed: event.composed,
            screenX: event.screenX,
            screenY: event.screenY,
            clientX: event.clientX,
            clientY: event.clientY,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            shiftKey: event.shiftKey,
            metaKey: event.metaKey,
            button: event.button,
            buttons: event.buttons,
            deltaX: 0,
            deltaY: resolveTerminalWheelDirection(event),
            deltaZ: 0,
            deltaMode: 1,
          })
          replay.add(line)
          element.dispatchEvent(line)
        }
      })
    return false
  })
}
