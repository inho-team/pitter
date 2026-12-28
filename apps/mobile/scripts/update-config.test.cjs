const test = require('node:test')
const assert = require('node:assert/strict')
const { updateConfig, checkProduction } = require('./update-config.cjs')
const { planPush } = require('./update-plan.cjs')
const config = require('../app.json').expo
const id = require('node:crypto').randomUUID()

test('unlinked development stays local and production is blocked', () => {
  const local = { ...config, extra: {}, updates: {} }
  assert.equal(updateConfig(local, {}), local)
  assert.throws(() => checkProduction(local))
  assert.throws(() => updateConfig(config, { PITTER_EXPO_PROJECT_ID: id + '/other' }))
})
test('the checked-in Pitter project resolves without CI overrides', () => {
  checkProduction(config)
  const built = updateConfig(config, {})
  checkProduction(built)
  assert.equal(built.owner, 'iknow-dev')
  assert.equal(built.slug, 'pitter')
  assert.equal(built.updates.url, 'https://u.expo.dev/e0a461df-23ca-4301-8358-31965b1d2174')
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
    const built = updateConfig(config, { EAS_BUILD_PROFILE: profile })
    assert.equal(built.updates.requestHeaders['expo-channel-name'], profile)
    assert.throws(() => checkProduction(built))
  }
})

test('native resources and dependencies block automatic updates even alongside JS', () => {
  for (const path of [
    'apps/mobile/assets/icon.png',
    'apps/mobile/assets/icon-foreground.png',
    'apps/mobile/assets/notification-icon.png',
    'apps/mobile/locales/en.json',
    'apps/mobile/app.json',
    'apps/mobile/package.json',
    'apps/mobile/modules/storage/index.ts',
    'apps/mobile/plugins/config.js',
    'pnpm-lock.yaml',
  ]) {
    assert.equal(planPush([path, 'apps/mobile/src/index.ts']), 'native', path)
  }
})

test('only changes that affect the mobile bundle need automatic publication', () => {
  assert.equal(planPush(['apps/mobile/UPDATES.md', 'apps/mobile/test/example.test.jsx']), 'skip')
  assert.equal(planPush(['apps/mobile/app/index.tsx', 'README.md']), 'ready')
  assert.equal(planPush(['apps/mobile/assets/help.png']), 'ready')
})

test('only local links in web and desktop dependency lists can differ without a native release', () => {
  const paths = [
    'pnpm-lock.yaml',
    'apps/mobile/src/index.ts',
    'apps/mobile/scripts/update-plan.cjs',
    'apps/mobile/scripts/update-config.test.cjs',
  ]
  const link =
    "      '@pitter/game-unity':\n        specifier: workspace:*\n        version: link:../../packages/game-unity\n"
  for (const app of ['apps/web', 'apps/desktop', 'apps/mobile', 'packages/app-core']) {
    const before =
      'importers:\n  ' + app + (app === 'apps/desktop' ? ':\n    devDependencies:\n' : ':\n    dependencies:\n')
    const after = before + link
    assert.equal(planPush(paths, { before, after }), ['apps/web', 'apps/desktop'].includes(app) ? 'ready' : 'native')
    for (const other of [
      after + 'snapshots:\n',
      after.replace('workspace:*', '1.0.0'),
      after.replace('packages/game-unity', 'packages/other'),
      after + '  apps/mobile:\n    dependencies:\n' + link,
    ]) {
      assert.equal(planPush(paths, { before, after: other }), 'native')
    }
  }
})

test('a version bump alone does not need a native release', () => {
  const paths = ['apps/mobile/app.json', 'apps/mobile/src/index.ts']
  const manifest = (change) => {
    const next = structuredClone(require('../app.json'))
    change(next.expo)
    return JSON.stringify(next)
  }
  const before = manifest(() => {})
  const bump = (expo) => {
    expo.version = '99.0.0'
    expo.android.versionCode += 1
  }
  assert.equal(planPush(paths, undefined, { before, after: manifest(bump) }), 'ready')
  assert.equal(planPush(paths.slice(0, 1), undefined, { before, after: manifest(bump) }), 'skip')
  assert.equal(planPush(paths), 'native')
  for (const change of [
    (expo) => (expo.android.permissions = ['android.permission.NEW']),
    (expo) => (expo.android.package = 'example.other'),
    (expo) => expo.plugins.push('new-plugin'),
    (expo) => (expo.runtimeVersion = 'other'),
  ]) {
    const after = manifest((expo) => {
      bump(expo)
      change(expo)
    })
    assert.equal(planPush(paths, undefined, { before, after }), 'native')
  }
})
