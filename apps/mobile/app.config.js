const { existsSync } = require('node:fs')
const { join } = require('node:path')

// If google-services.json from Firebase is present, include it in the Android app. Without it, Android gets no notifications.
const file = './google-services.json'

const { updateConfig } = require('./scripts/update-config.cjs')
module.exports = ({ config }) => {
  config = updateConfig(config, process.env)
  if (process.env.EAS_BUILD_PROFILE === 'development') {
    config = {
      ...config,
      plugins: config.plugins.map((plugin) =>
        Array.isArray(plugin) && plugin[0] === 'expo-notifications'
          ? [plugin[0], { ...plugin[1], mode: 'development' }]
          : plugin,
      ),
    }
  }
  return existsSync(join(__dirname, file))
    ? { ...config, android: { ...config.android, googleServicesFile: file } }
    : config
}
