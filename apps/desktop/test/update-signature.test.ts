import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, onTestFinished } from 'vitest'
import { authenticUpdate, releaseText } from '../src/update-signature.js'
import { updateKey } from '../src/update-key.js'
import { signedRelease, signingPublicKey } from './signed-release.js'

test('only an unmodified tagged manifest signed by a pinned key is eligible', () => {
  const r = signedRelease('v1.1.0')
  const check = (patch: Partial<typeof r>) => authenticUpdate({ ...r, ...patch }, signingPublicKey)
  expect(check({})).toBe(true)
  expect(authenticUpdate(r)).toBe(false)
  expect(releaseText(r.body)).toBe('Release details')
  // Files for other uses may be published beside the installers.
  const other = { ...r.assets[0]!, name: 'pitter-background-win-x64.zip', digest: 'sha256:' + '2'.repeat(64) }
  expect(check({ assets: [...r.assets, other] })).toBe(true)
  expect(check({ tag_name: 'v1.1.1' })).toBe(false)
  expect(check({ body: '' })).toBe(false)
  expect(check({ body: r.body + r.body })).toBe(false)
  expect(check({ body: r.body.replace('v1 ', 'v2 ') })).toBe(false)
  expect(check({ assets: r.assets.slice(1) })).toBe(false)
  expect(check({ assets: [...r.assets, ...r.assets] })).toBe(false)
  for (const asset of r.assets) {
    expect(
      check({ assets: r.assets.map((a) => (a === asset ? { ...a, digest: 'sha256:' + '1'.repeat(64) } : a)) }),
    ).toBe(false)
  }
})

test('the exact workflow signer and desktop verifier agree for a nightly tag', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pitter-signing-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const yaml = readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll(
    '\r\n',
    '\n',
  )
  expect(yaml).toContain('environment: desktop-update-signing')
  expect(yaml).toContain('--generate-notes --notes-file release-note.txt')
  const signer = yaml.split("node --input-type=module <<'NODE'\n")[1]!.split('\n          NODE')[0]!
  const pinned = updateKey.split('\n')[1]!
  expect(signer).toContain(pinned)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const r = signedRelease('v1.1.0-nightly.42')
  writeFileSync(join(cwd, 'SHA256SUMS'), r.assets.map((a) => a.digest.slice(7) + '  ' + a.name + '\n').join(''))
  const run = (script: string) =>
    execFileSync(process.execPath, ['--input-type=module', '-'], {
      cwd,
      input: script,
      stdio: 'pipe',
      env: {
        ...process.env,
        TAG: r.tag_name,
        SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      },
    })
  expect(() => run(signer)).toThrow()
  run(signer.replace(pinned, spki))
  r.body = readFileSync(join(cwd, 'release-note.txt'), 'utf8')
  expect(authenticUpdate(r, publicKey.export({ format: 'pem', type: 'spki' }).toString())).toBe(true)
})
