const { execFileSync } = require('node:child_process')
const config = require('../app.json').expo

// Include files consumed by native config plugins, such as the splash and notification icons.
function nativeFiles(value) {
  if (value && typeof value === 'object') return Object.values(value).flatMap(nativeFiles)
  if (typeof value !== 'string' || !value.startsWith('./')) return []
  return ['apps/mobile/' + value.slice(2)]
}

const resources = new Set(nativeFiles(config))

// Compare the complete lockfiles, ignoring only direct local workspace links in
// the desktop and web importers. New packages, snapshots and shared dependencies
// must still block publication. Never ignore the mobile importer.
function withoutDesktopLinks(lock) {
  const lines = lock.split('\n')
  let importers = false
  let desktop = false
  let dependencies = false
  const rest = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\S/.test(line)) importers = line === 'importers:'
    if (/^  \S/.test(line)) desktop = line === '  apps/desktop:' || line === '  apps/web:'
    if (/^    \S/.test(line)) dependencies = line === '    dependencies:' || line === '    devDependencies:'
    const name = /^      '@pitter\/([a-z0-9-]+)':$/.exec(line)?.[1]
    if (
      importers &&
      desktop &&
      dependencies &&
      name &&
      lines[i + 1] === '        specifier: workspace:*' &&
      lines[i + 2] === '        version: link:../../packages/' + name
    ) {
      i += 2
      continue
    }
    rest.push(line)
  }
  return rest.join('\n')
}

// Expo leaves the display version and Android build number out of the runtime fingerprint.
function withoutVersion(manifest) {
  const { expo, ...rest } = JSON.parse(manifest)
  const { version: _, android: { versionCode: __, ...android } = {}, ...app } = expo
  return JSON.stringify({ ...rest, expo: { ...app, android } })
}

function planPush(paths, locks, manifests) {
  let bundleChanged = false
  for (const path of paths) {
    if (path === 'pnpm-lock.yaml') {
      if (!locks || withoutDesktopLinks(locks.before) !== withoutDesktopLinks(locks.after)) return 'native'
      continue
    }
    if (path === 'apps/mobile/app.json') {
      if (!manifests || withoutVersion(manifests.before) !== withoutVersion(manifests.after)) return 'native'
      continue
    }
    if (resources.has(path)) return 'native'
    if (!path.startsWith('apps/mobile/')) continue
    const file = path.slice('apps/mobile/'.length)
    if (file === 'scripts/update-plan.cjs' || file === 'scripts/update-config.test.cjs') continue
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
  const paths = diff.split('\0')
  const show = (ref, file) =>
    execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const both = (file) => (paths.includes(file) ? { before: show(base, file), after: show(head, file) } : undefined)
  console.log(planPush(paths, both('pnpm-lock.yaml'), both('apps/mobile/app.json')))
}
