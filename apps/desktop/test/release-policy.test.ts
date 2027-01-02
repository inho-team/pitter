import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, test, onTestFinished } from 'vitest'
import { releases } from '../src/release.js'
const root = fileURLToPath(new URL('../../../', import.meta.url))
test('all external actions are pinned with their release version', () => {
  const dir = join(root, '.github/workflows')
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    for (const [, use] of readFileSync(join(dir, file), 'utf8').matchAll(/^\s*(?:- )?uses:\s*(.+)$/gm)) {
      if (!use!.startsWith('./')) expect(use).toMatch(/^[\w./-]+@[a-f0-9]{40} # v\d+\.\d+\.\d+$/)
    }
  }
})
test('both download guides use the stable release page even when an installer is missing', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const base = 'https://github.com/inho-team/pitter-releases/releases/'
  const sections = readme.split(/^## /m)
  const guides = sections.filter((section) => section.includes('SHA256SUMS') || section.includes('- Downloads:'))
  expect(guides).toHaveLength(2)
  for (const guide of guides) {
    expect(guide).toContain('](' + base + 'latest)')
    expect(guide).not.toContain(base + 'tag/')
  }
  expect(readme).not.toContain(base + 'download/')
  expect(readme).not.toContain(base + 'latest/download/')
})
test('a stable release needs every installer, and only nightlies become prereleases', () => {
  const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8').replaceAll('\r\n', '\n')
  const publish = workflow.slice(workflow.indexOf('\n  publish:\n'))
  const files = 'pitter-mac-arm64.dmg pitter-mac-x64.dmg pitter-win-x64.exe'
  // A missing installer fails the checksum step, so no release is created.
  const strict = publish.indexOf('set -euo pipefail')
  const checksums = publish.indexOf('sha256sum ' + files + ' > SHA256SUMS\n')
  const create = publish.indexOf('gh release create')
  const token = publish.indexOf('test -n "$PUBLIC_TOKEN"')
  expect(strict).toBeGreaterThan(0)
  expect(checksums).toBeGreaterThan(strict)
  expect(create).toBeGreaterThan(checksums)
  expect(token).toBeGreaterThan(0)
  expect(token).toBeLessThan(create)
  expect(publish.slice(create)).toContain(files + ' SHA256SUMS')
  expect(publish).toContain('needs: [version, build, background]')
  // The signed list names only the installers. The bundles of the background app have their own list.
  expect(publish.match(/> SHA256SUMS\n/g)).toHaveLength(1)
  expect(publish).toContain('sha256sum "${background[@]}" > BACKGROUND-SHA256SUMS\n')
  expect(publish.slice(create)).toContain(files + ' SHA256SUMS "${background[@]}"')
  expect(publish).not.toContain('--draft')
  // The stable path keeps the default, which moves releases/latest. Prereleases never do.
  expect(publish).toContain('args=(--verify-tag)\n')
  expect(publish).toMatch(/== schedule \]\]; then\n\s+args=\(--prerelease --target/)
  expect(publish).toMatch(/args=\(--prerelease --target "\$GITHUB_SHA"\)\n\s+public\+=\(--prerelease\)\n\s+fi/)
  expect(publish.match(/--prerelease/g)).toHaveLength(2)
})
test('publishes to the repository the app reads without internal pull request titles', () => {
  const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8').replaceAll('\r\n', '\n')
  const target = /PUBLIC_REPOSITORY: (\S+)/.exec(workflow)?.[1]
  expect(releases).toBe(`https://github.com/${target}/releases`)
  const upload = workflow.split('\n').find((line) => line.includes('publish "$PUBLIC_REPOSITORY"'))
  expect(upload).toContain('--notes-file public-note.txt')
  expect(upload).not.toContain('--generate-notes')
})
test('every job that uses a runner has a time limit', () => {
  const dir = join(root, '.github/workflows')
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const jobs = readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n').split('\njobs:\n')[1]!
    for (const job of jobs.split(/^(?= {2}[\w-]+:$)/m).filter((j) => /^ {4}runs-on:/m.test(j)))
      expect(job, file).toMatch(/^ {4}timeout-minutes: /m)
  }
})
test('synchronizes manifests without advertising a draft or prerelease and rejects stale metadata', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pitter-version-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [join(root, 'scripts/release-version.mjs'), ...args], { cwd, stdio: 'pipe' })
  for (const file of ['README.md', 'apps/desktop/package.json', 'apps/mobile/app.json'])
    cpSync(join(root, file), join(cwd, file))
  writeFileSync(
    join(cwd, 'version.json'),
    JSON.stringify({ version: '8.1.2', versionCode: 41, releaseDate: '2026-12-27' }),
  )
  expect(() => run('check')).toThrow()
  const before = readFileSync(join(cwd, 'README.md'), 'utf8')
  run('sync')
  run('check')
  expect(() => run('check', 'v8.1.3')).toThrow(/tag mismatch/)
  expect(JSON.parse(readFileSync(join(cwd, 'apps/mobile/app.json'), 'utf8')).expo.android.versionCode).toBe(41)
  expect(JSON.parse(readFileSync(join(cwd, 'apps/desktop/package.json'), 'utf8')).version).toBe('8.1.2')
  expect(readFileSync(join(cwd, 'README.md'), 'utf8')).toBe(before)
  writeFileSync(
    join(cwd, 'version.json'),
    JSON.stringify({ version: '9007199254740992.1.2', versionCode: 42, releaseDate: '2026-12-27' }),
  )
  expect(() => run('sync')).toThrow(/Invalid version/)
})

test('release builds install dependencies on clean runners and use the verified commit', () => {
  const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8').replaceAll('\r\n', '\n')
  const build = workflow.slice(workflow.indexOf('\n  build:\n'), workflow.indexOf('\n  publish:\n'))
  const install = build.indexOf('pnpm install --frozen-lockfile')
  expect(install).toBeGreaterThan(0)
  for (const platform of ['mac', 'win']) {
    expect(build.indexOf('pnpm --filter @pitter/desktop dist:' + platform)).toBeGreaterThan(install)
  }
  expect(workflow).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
  expect(workflow).toContain('git merge-base --is-ancestor "$commit" "$GITHUB_SHA"')
  const verify = workflow.indexOf('GITHUB_SHA="$commit" node scripts/release-ci.mjs')
  expect(verify).toBeGreaterThan(0)
  expect(workflow.indexOf('git checkout --detach "$commit"')).toBeGreaterThan(verify)
  expect(build).toContain('ref: ${{ needs.version.outputs.commit }}')
})
