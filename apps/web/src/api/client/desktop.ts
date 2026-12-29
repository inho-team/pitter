import type { PitterBridge } from '@pitter/protocol'

export type {
  AwakeSetting,
  AwakeState,
  DesktopCommand,
  PasswordBridge,
  ExtensionBridge,
  AppUpdate,
  DesktopState,
  NetworkState,
} from '@pitter/protocol'

declare global {
  interface Window {
    pitter?: PitterBridge
    krill?: PitterBridge
  }
}
