const projectPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

function updateConfig(config, env) {
  const id = env.PITTER_EXPO_PROJECT_ID || config.extra?.eas?.projectId
  if (!id) return config
  if (!projectPattern.test(id) || id.length !== 36) throw new Error('Invalid PITTER_EXPO_PROJECT_ID')
  const channel = env.EAS_BUILD_PROFILE || 'production'
  if (!['development', 'preview', 'production'].includes(channel)) throw new Error('Unknown mobile build channel')
  return {
    ...config,
    ...(env.PITTER_EXPO_OWNER ? { owner: env.PITTER_EXPO_OWNER } : {}),
    extra: { ...config.extra, eas: { ...config.extra?.eas, projectId: id } },
    updates: {
      ...config.updates,
      url: 'https://u.expo.dev/' + id,
      requestHeaders: { ...config.updates?.requestHeaders, 'expo-channel-name': channel },
    },
  }
}

function checkProduction(config) {
  const id = config.extra?.eas?.projectId
  if (
    !id ||
    !projectPattern.test(id) ||
    config.updates?.url !== 'https://u.expo.dev/' + id ||
    config.runtimeVersion?.policy !== 'fingerprint' ||
    config.updates?.requestHeaders?.['expo-channel-name'] !== 'production'
  ) {
    throw new Error('Configure PITTER_EXPO_PROJECT_ID and the production channel before building or publishing.')
  }
}

module.exports = { updateConfig, checkProduction }
if (require.main === module) checkProduction(require('../app.config.js')({ config: require('../app.json').expo }))
