/**
 * Text sent to the screen is fixed per code. Raw device text may contain a serial or udid, so it goes to neither the screen nor the log.
 */
const CLIENT_MESSAGE: Record<string, string> = {
  stream_unsupported: "This device's screen format is not supported",
  stream_failed: 'Could not receive the device screen stream',
  open_failed: 'Could not open the device screen',
  physical_device: 'A real phone cannot be turned off here. Turn it off on the phone',
  boot_timeout: 'Timed out waiting for the emulator to start',
  input_failed: 'Could not send the input',
  bad_input: 'Unknown input',
}
export function clientMessage(code: string): string {
  return CLIENT_MESSAGE[code] ?? CLIENT_MESSAGE.open_failed!
}

/** Errors shown to the screen with a status code. */
export class DeviceError extends Error {
  constructor(readonly code: string) {
    super(clientMessage(code))
    this.name = 'DeviceError'
  }
}
export class DeviceSessionNotFound extends Error {
  constructor() {
    super('There is no device screen session')
  }
}
/** The Android emulator to turn off is not running (not in adb). */
export class DeviceNotRunning extends Error {
  constructor() {
    super('Could not find the running emulator')
    this.name = 'DeviceNotRunning'
  }
}
export class BadDeviceId extends Error {
  constructor() {
    super('The device id format is not valid (ios:<id> or android:<id>)')
  }
}

export type Platform = 'ios' | 'android'

export function parseDeviceId(id: string): { platform: Platform; targetId: string } {
  const m = /^(ios|android):(.+)$/.exec(id)
  if (!m) throw new BadDeviceId()
  return { platform: m[1] as Platform, targetId: m[2]! }
}

/**
 * The kind of error to log. The raw text (message) may contain a serial, udid or path, so it is not used;
 * only names and fixed identifiers are (device and errno codes).
 */
export function errorKind(e: unknown): string {
  if (!(e instanceof Error)) return typeof e
  const name = /^\w{1,40}$/.test(e.name) ? e.name : 'Error'
  const ident = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(v) ? v : undefined)
  let detail: string | undefined
  if (e instanceof DeviceError) detail = ident(e.code)
  else {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code)) detail = code
  }
  return detail ? `${name}/${detail}` : name
}
