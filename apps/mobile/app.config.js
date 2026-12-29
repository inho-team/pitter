const { existsSync } = require('node:fs')
const { join } = require('node:path')

// If google-services.json from Firebase is present, include it in the Android app. Without it, Android gets no notifications.
const file = './google-services.json'

const { updateConfig } = require('./scripts/update-config.cjs')
module.exports = ({ config }) => {
  config = updateConfig(config, process.env)
  const mode = process.env.EAS_BUILD_PROFILE === 'development' ? 'development' : 'production'
  // expo-notifications only fills an absent entitlement. Override any value from an earlier iOS build.
  config = {
    ...config,
    ios: {
      ...config.ios,
      entitlements: { ...config.ios?.entitlements, 'aps-environment': mode },
    },
    plugins: config.plugins.map((plugin) =>
      Array.isArray(plugin) && plugin[0] === 'expo-notifications' ? [plugin[0], { ...plugin[1], mode }] : plugin,
    ),
  }
  return existsSync(join(__dirname, file))
    ? { ...config, android: { ...config.android, googleServicesFile: file } }
    : config
}
