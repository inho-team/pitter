import type { SecretBox } from '../src/shared/secret-box.js'

// A reversible fixture for tests that restart the service.
export const tokenBox: SecretBox = {
  seal: async (text) => Buffer.from(text).reverse(),
  open: async (bytes) => Buffer.from(bytes).reverse().toString(),
}
