import type { DeviceInput } from '@pitter/protocol'

// android.view.KeyEvent codes and USB HID Keyboard/Keypad usages.
export const KEY_CODES: Record<Extract<DeviceInput, { type: 'key' }>['key'], { android: number; hid: number }> = {
  enter: { android: 66, hid: 0x28 },
  escape: { android: 111, hid: 0x29 },
  backspace: { android: 67, hid: 0x2a },
  tab: { android: 61, hid: 0x2b },
  home: { android: 122, hid: 0x4a },
  pageUp: { android: 92, hid: 0x4b },
  delete: { android: 112, hid: 0x4c },
  end: { android: 123, hid: 0x4d },
  pageDown: { android: 93, hid: 0x4e },
  arrowRight: { android: 22, hid: 0x4f },
  arrowLeft: { android: 21, hid: 0x50 },
  arrowDown: { android: 20, hid: 0x51 },
  arrowUp: { android: 19, hid: 0x52 },
}
export const ANDROID_BUTTON: Record<Extract<DeviceInput, { type: 'button' }>['name'], number> = {
  back: 4,
  home: 3,
  lock: 26,
  recents: 187,
  volumeUp: 24,
  volumeDown: 25,
}
