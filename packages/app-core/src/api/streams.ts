import type { DeviceStatus, DeviceCopied, DeviceInput, ScreenInput, ScreenStatus } from '@pitter/protocol'

/** What the device WS gives the screen: state (JSON), frames (binary, ArrayBuffer), close (close code). */
export type DeviceHandlers = {
  /** State and text copied on the device. */
  status(s: DeviceStatus | DeviceCopied): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
/** An open device WS. Sends input and closes. */
export type DeviceConnection = { send(input: DeviceInput): void; close(): void }

/** What the computer screen WS gives. Same shape as the device WS. */
export type ScreenHandlers = {
  status(s: ScreenStatus): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type ScreenConnection = { send(input: ScreenInput): void; close(): void }
