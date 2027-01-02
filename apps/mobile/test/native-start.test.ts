import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { DEFAULT_SKIN } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import ko from '../locales/ko.json'
import { SKIN_PALETTES } from '../src/ui/tokens'

const root = fileURLToPath(new URL('../', import.meta.url))
const cli = createRequire(import.meta.url).resolve('expo/bin/cli')
// 플러그인이 다른 플러그인의 권한을 지울 수 있어 모두 적용한 뒤의 결과를 검사한다.
function introspect(profile: string) {
  return JSON.parse(
    execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
      cwd: root,
      env: { ...process.env, EAS_BUILD_PROFILE: profile, EXPO_OFFLINE: '1' },
      encoding: 'utf8',
    }),
  )
}
const config = introspect('production')
const { android, ios } = config._internal.modResults

test('QR 스캔에는 카메라만 허용하고 녹음 권한은 제거한다', () => {
  const permissions = android.manifest.manifest['uses-permission'].map((entry: { $: object }) => entry.$)
  expect(permissions).toContainEqual({ 'android:name': 'android.permission.CAMERA' })
  expect(permissions).not.toContainEqual(
    expect.objectContaining({ 'android:name': 'android.permission.CAMERA', 'tools:node': 'remove' }),
  )
  expect(permissions).toContainEqual({ 'android:name': 'android.permission.RECORD_AUDIO', 'tools:node': 'remove' })
  expect(ios.infoPlist.NSMicrophoneUsageDescription).toBeUndefined()
})

test('iOS의 기본 권한 안내에 QR 스캔과 Face ID 앱 잠금 용도가 남는다', () => {
  expect(ios.infoPlist).toMatchObject(ko.ios)
})

test('시작 화면은 Pitter 로고와 기본 스킨의 주야간 배경을 사용한다', () => {
  const [, splash] = config.plugins.find(([name]: [string]) => name === 'expo-splash-screen')
  expect(splash.image).toBe(config.android.adaptiveIcon.foregroundImage)
  expect(existsSync(join(root, splash.image))).toBe(true)
  expect(ios.infoPlist.UILaunchStoryboardName).toBe('SplashScreen')
  const { light, dark } = SKIN_PALETTES[DEFAULT_SKIN]
  expect(splash.backgroundColor).toBe(light.canvas)
  expect(splash.dark.backgroundColor).toBe(dark.canvas)
  expect(android.colors.resources.color).toContainEqual({ $: { name: 'splashscreen_background' }, _: light.canvas })
  expect(android.colorsNight.resources.color).toContainEqual({ $: { name: 'splashscreen_background' }, _: dark.canvas })
  expect(android.colors.resources.color).toContainEqual({ $: { name: 'activityBackground' }, _: light.canvas })
  expect(android.colorsNight.resources.color).toContainEqual({
    $: { name: 'activityBackground' },
    _: '@color/splashscreen_background',
  })
  expect(android.styles.resources.style).toContainEqual(
    expect.objectContaining({
      $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' },
      item: expect.arrayContaining([
        { $: { name: 'windowSplashScreenAnimatedIcon' }, _: '@drawable/splashscreen_logo' },
      ]),
    }),
  )
})

test('release notifications use production APNs and the Android default channel and icon', () => {
  expect(ios.entitlements['aps-environment']).toBe('production')
  const metadata = android.manifest.manifest.application[0]['meta-data'].map((entry: { $: object }) => entry.$)
  expect(metadata).toContainEqual({
    'android:name': 'com.google.firebase.messaging.default_notification_channel_id',
    'android:value': 'default',
  })
  for (const prefix of ['com.google.firebase.messaging', 'expo.modules.notifications']) {
    expect(metadata).toContainEqual({
      'android:name': prefix + '.default_notification_icon',
      'android:resource': '@drawable/notification_icon',
    })
    expect(metadata).toContainEqual({
      'android:name': prefix + '.default_notification_color',
      'android:resource': '@color/notification_icon_color',
    })
  }
  expect(android.colors.resources.color).toContainEqual({
    $: { name: 'notification_icon_color' },
    _: config.android.adaptiveIcon.backgroundColor,
  })
})

test.each([
  ['development', 'development'],
  ['preview', 'production'],
])('%s uses %s APNs', (profile, mode) => {
  expect(introspect(profile)._internal.modResults.ios.entitlements['aps-environment']).toBe(mode)
})

test.each([
  ['development', 'production', 'development'],
  ['preview', 'development', 'production'],
  ['production', 'development', 'production'],
])('%s replaces the previous APNs entitlement and preserves other capabilities', (profile, previous, expected) => {
  const load = createRequire(import.meta.url)
  const configure = load('../app.config.js')
  const base = load('../app.json').expo
  const entitlements = {
    'aps-environment': previous,
    'com.apple.developer.associated-domains': ['applinks:example.org'],
  }
  vi.stubEnv('EAS_BUILD_PROFILE', profile)
  try {
    const result = configure({ config: { ...base, ios: { ...base.ios, entitlements } } })
    expect(result.ios.entitlements).toEqual({ ...entitlements, 'aps-environment': expected })
  } finally {
    vi.unstubAllEnvs()
  }
})

test('production blocks legacy storage, overlays and microphone permissions', () => {
  const permissions = android.manifest.manifest['uses-permission'].map((entry: { $: object }) => entry.$)
  for (const name of ['READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'SYSTEM_ALERT_WINDOW', 'RECORD_AUDIO']) {
    expect(permissions).toContainEqual({ 'android:name': 'android.permission.' + name, 'tools:node': 'remove' })
  }
})

test.each([
  [config.icon, 1024, 2],
  ['../../docs/mobile-store/play-icon.png', 512, 6],
] as const)('store icon %s has the required PNG dimensions and color type', (file, size, color) => {
  const png = readFileSync(join(root, file))
  expect(png.toString('ascii', 1, 4)).toBe('PNG')
  expect(png.readUInt32BE(16)).toBe(size)
  expect(png.readUInt32BE(20)).toBe(size)
  expect(png[24]).toBe(8)
  expect(png[25]).toBe(color)
})

test('iOS can wake the app to remove a notification that was read elsewhere', () => {
  expect(ios.infoPlist.UIBackgroundModes).toContain('remote-notification')
})
