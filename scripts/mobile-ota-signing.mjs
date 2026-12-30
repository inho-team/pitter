import { checkProduction } from '../apps/mobile/scripts/update-config.cjs'

// Compare resolved Expo settings with an independent policy before switching runtimes.
// Matching a path does not verify certificate contents or a signed manifest.
export function checkSigningConfig(config, policy) {
  checkProduction(config)
  const { codeSigningCertificate, codeSigningMetadata } = config.updates
  if (
    typeof policy?.certificate !== 'string' ||
    !policy.certificate.trim() ||
    codeSigningCertificate !== policy.certificate
  ) {
    throw new Error('Set the approved OTA certificate path before switching runtimes.')
  }
  if (typeof policy.keyid !== 'string' || !policy.keyid.trim() || codeSigningMetadata?.keyid !== policy.keyid) {
    throw new Error('Set the approved OTA key ID before switching runtimes.')
  }
  if (codeSigningMetadata.alg !== 'rsa-v1_5-sha256') {
    throw new Error('Set the OTA signing algorithm to rsa-v1_5-sha256 before switching runtimes.')
  }
}
