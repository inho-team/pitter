import { requireNativeModule } from 'expo'

// Expo File.moveSync with overwrite deletes the destination before moving on iOS.
export const deviceStorage = requireNativeModule<{
  seal(scope: string, label: string, bytes: Uint8Array): Uint8Array
  unseal(scope: string, label: string, bytes: Uint8Array): Uint8Array
  writeOutbox(bytes: Uint8Array): void
  readPrefs(): string | null
  write(name: string, text: string): void
}>('DeviceStorage')
