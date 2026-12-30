import { vi } from 'vitest'
// Unit tests run without the native Keychain/Keystore module.
vi.mock('../src/connection/proof', () => ({ proof: () => ({}), prepareProofKey: () => undefined }))
