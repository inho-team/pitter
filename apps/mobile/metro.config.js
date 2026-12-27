const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const shared = ['protocol', 'app-core', 'recovery'].map(
  (name) => path.resolve(__dirname, '../../packages', name, 'src') + path.sep,
)

// packages/protocol writes './agent.js' the Node way, but the real file is agent.ts. Metro does not do this mapping.
config.resolver.resolveRequest = (context, name, platform) => {
  const local =
    shared.some((root) => context.originModulePath.startsWith(root)) && name.startsWith('.') && name.endsWith('.js')
  return context.resolveRequest(context, local ? name.slice(0, -3) : name, platform)
}

module.exports = config
