import { requireNativeModule } from 'expo'

// Expo File.moveSync with overwrite deletes the destination before moving on iOS.
export const deviceStorage = requireNativeModule<{
  readPrefs(): string | null
  write(name: string, text: string): void
}>('DeviceStorage')
