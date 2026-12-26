const test = require('node:test')
const assert = require('node:assert/strict')
const { updateConfig, checkProduction } = require('./update-config.cjs')
const config = require('../app.json').expo
const id = require('node:crypto').randomUUID()

test('unlinked development stays local and production is blocked', () => {
  assert.equal(updateConfig(config, {}), config)
  assert.throws(() => checkProduction(config))
  assert.throws(() => updateConfig(config, { PITTER_EXPO_PROJECT_ID: id + '/other' }))
})
test('production connects the same project and keeps the native fingerprint', () => {
  const built = updateConfig(config, { PITTER_EXPO_PROJECT_ID: id, EXPO_TOKEN: 'private' })
  checkProduction(built)
  assert.equal(built.updates.url, 'https://u.expo.dev/' + id)
  assert.equal(JSON.stringify(built).includes('private'), false)
  assert.throws(() => checkProduction({ ...built, runtimeVersion: '1' }))
})
test('non-production profiles cannot receive production updates', () => {
  for (const profile of ['preview', 'development']) {
    const built = updateConfig(config, { PITTER_EXPO_PROJECT_ID: id, EAS_BUILD_PROFILE: profile })
    assert.equal(built.updates.requestHeaders['expo-channel-name'], profile)
    assert.throws(() => checkProduction(built))
  }
})
