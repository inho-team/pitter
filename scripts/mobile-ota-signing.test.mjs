import assert from 'node:assert/strict'
import test from 'node:test'
import { checkProduction, updateConfig } from '../apps/mobile/scripts/update-config.cjs'
import { checkSigningConfig } from './mobile-ota-signing.mjs'

const certificate = './fixtures/ota.pem'
const metadata = { keyid: 'main', alg: 'rsa-v1_5-sha256' }
const policy = { certificate, keyid: 'main' }
const signed = { codeSigningCertificate: certificate, codeSigningMetadata: metadata }

function production(updates = {}, profile = 'production') {
  return updateConfig(
    { runtimeVersion: { policy: 'fingerprint' }, updates },
    { PITTER_EXPO_PROJECT_ID: '00000000-0000-4000-8000-000000000001', EAS_BUILD_PROFILE: profile },
  )
}

test('production routing alone cannot establish signing readiness', () => {
  const unsigned = production()
  checkProduction(unsigned)
  assert.throws(() => checkSigningConfig(unsigned, policy), /certificate/)
})

test('the resolved production config retains the approved signing settings', () => {
  checkSigningConfig(production(signed), policy)
  assert.throws(() => checkSigningConfig(production(signed, 'preview'), policy), /production channel/)
})

test('require an independent, nonempty certificate path and key ID', () => {
  for (const path of [undefined, '', ' ', './other.pem']) {
    const config = production({ ...signed, codeSigningCertificate: path })
    assert.throws(() => checkSigningConfig(config, policy), /certificate/)
  }
  const blank = production({ ...signed, codeSigningCertificate: ' ' })
  assert.throws(() => checkSigningConfig(blank, { ...policy, certificate: ' ' }), /certificate/)
  const noId = production({ ...signed, codeSigningMetadata: { ...metadata, keyid: '' } })
  assert.throws(() => checkSigningConfig(noId, { ...policy, keyid: '' }), /key ID/)
})

test('reject missing or mismatched signing metadata', () => {
  for (const value of [undefined, {}, { alg: metadata.alg }, { ...metadata, keyid: 'other' }]) {
    const config = production({ ...signed, codeSigningMetadata: value })
    assert.throws(() => checkSigningConfig(config, policy), /key ID/)
  }
  for (const alg of [undefined, '', 'none']) {
    const config = production({ ...signed, codeSigningMetadata: { ...metadata, alg } })
    assert.throws(() => checkSigningConfig(config, policy), /algorithm/)
  }
})
