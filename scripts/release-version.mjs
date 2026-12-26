import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const read = (file) => readFileSync(file, 'utf8')
const [command, tag] = process.argv.slice(2)
if (!['sync', 'check'].includes(command) || (command === 'sync' && tag))
  throw Error('Usage: release-version.mjs sync | check [vX.Y.Z]')
const { version, versionCode, releaseDate } = JSON.parse(read('version.json'))
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
if (
  typeof version !== 'string' ||
  !stable.test(version) ||
  !version.split('.').every((part) => Number.isSafeInteger(Number(part))) ||
  !Number.isInteger(versionCode) ||
  versionCode < 1 ||
  versionCode > 2100000000
)
  throw Error('Invalid version or Android versionCode')
if (!/^\d{4}-\d\d-\d\d$/.test(releaseDate) || new Date(releaseDate).toISOString().slice(0, 10) !== releaseDate)
  throw Error('Invalid release date')
const desktop = 'apps/desktop/package.json'
const mobile = 'apps/mobile/app.json'
const app = JSON.parse(read(desktop))
const expo = JSON.parse(read(mobile))
const readme = read('README.md')
const section = /## 다운로드와 설치[\s\S]*?(?=### 설치하기 전에 준비할 것)/
const next = readme.replace(section, (block) =>
  block.replace(/v\d+\.\d+\.\d+/g, 'v' + version).replace(/\(\d{4}-\d\d-\d\d\)/, '(' + releaseDate + ')'),
)
const downloads = next.match(section)?.[0]
if (
  !downloads?.includes('Pitter v' + version) ||
  !downloads.includes('/tag/v' + version + ')(' + releaseDate + ')') ||
  !downloads.includes('/download/v' + version + '/SHA256SUMS')
)
  throw Error('Check README download links')
if (command === 'sync') {
  app.version = expo.expo.version = version
  expo.expo.android.versionCode = versionCode
  for (const [file, data] of [
    [desktop, app],
    [mobile, expo],
  ])
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  writeFileSync('README.md', next)
} else {
  if (
    app.version !== version ||
    expo.expo.version !== version ||
    expo.expo.android.versionCode !== versionCode ||
    next !== readme
  )
    throw Error('Run node scripts/release-version.mjs sync')
  if (tag !== undefined) {
    if (tag !== 'v' + version) throw Error('Release tag mismatch: expected v' + version)
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    const prior = git('tag', '--list', 'v*', '--sort=-version:refname')
      .split('\n')
      .find((t) => t !== tag && stable.test(t.slice(1)))
    if (!prior) throw Error('Missing previous stable tag. Fetch release history.')
    const ref = 'refs/tags/' + prior
    // v0.4.0 predates the first mobile manifest. Later tags must always carry it.
    const beforeMobile = prior === 'v0.4.0' && !git('ls-tree', '--name-only', ref, '--', mobile)
    const previous = beforeMobile ? 0 : JSON.parse(git('show', ref + ':' + mobile)).expo.android.versionCode
    if (!Number.isInteger(previous) || versionCode <= previous)
      throw Error('Android versionCode must exceed ' + previous + ' from ' + prior)
    const old = prior.slice(1).split('.').map(Number)
    const delta = version
      .split('.')
      .map((n, i) => Number(n) - old[i])
      .find(Boolean)
    if (!(delta > 0)) throw Error('Version must exceed ' + prior)
  }
}
