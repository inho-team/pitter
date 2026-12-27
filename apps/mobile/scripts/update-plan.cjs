const { execFileSync } = require('node:child_process')
const config = require('../app.json').expo

// Include files consumed by native config plugins, such as the splash and notification icons.
function nativeFiles(value) {
  if (value && typeof value === 'object') return Object.values(value).flatMap(nativeFiles)
  if (typeof value !== 'string' || !value.startsWith('./')) return []
  return ['apps/mobile/' + value.slice(2)]
}

const resources = new Set(nativeFiles(config))

function planPush(paths) {
  let bundleChanged = false
  for (const path of paths) {
    if (path === 'pnpm-lock.yaml' || resources.has(path)) return 'native'
    if (!path.startsWith('apps/mobile/')) continue
    const file = path.slice('apps/mobile/'.length)
    if (/^(test\/|vitest\.config\.mts$)|\.md$/i.test(file)) continue
    if (!/^(app|src|assets)\//.test(file)) return 'native'
    bundleChanged = true
  }
  return bundleChanged ? 'ready' : 'skip'
}

module.exports = { planPush }

if (require.main === module) {
  const [base, head] = process.argv.slice(2)
  const diff = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', base, head, '--', 'apps/mobile', 'pnpm-lock.yaml'],
    { encoding: 'utf8' },
  )
  console.log(planPush(diff.split('\0')))
}
