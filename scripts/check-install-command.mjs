// Runs the install command shown in settings against a local copy of a release. Installs the background app, so CI only.
// Usage: node scripts/check-install-command.mjs <bundle.zip> <unpacked bundle>
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { INSTALL_COMMANDS, LATEST } from '../apps/web/src/settings/install-commands.ts'

if (!process.env.CI) throw new Error('This installs the background app on this computer. Run it in CI.')
const windows = process.platform === 'win32'
const [asset, bundle] = process.argv.slice(2).map((path) => resolve(path))
const name = basename(asset)
const zip = readFileSync(asset)
const sums = (data) => Buffer.from(`${createHash('sha256').update(data).digest('hex')}  ${name}\n`)

let files = {}
const server = createServer((request, response) => {
  const body = files[request.url.slice(1)]
  response.writeHead(body ? 200 : 404).end(body)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const url = `http://127.0.0.1:${server.address().port}/`

const run = (file, args) =>
  new Promise((done, fail) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (data) => (out += data))
    child.on('error', fail)
    child.on('close', (code) => done({ code, out }))
  })
const daemon = (...args) =>
  run(join(bundle, windows ? 'node.exe' : 'runtime/node'), [join(bundle, 'daemon.mjs'), ...args])
const running = async () => (await daemon('status')).out.split(/\r?\n/).includes('Running')
const install = (served) => {
  files = served
  const command = INSTALL_COMMANDS[windows ? 'windows' : 'mac'].replace(LATEST, url)
  assert.ok(command.includes(url))
  // Restricted is the default script policy on Windows.
  return windows
    ? run('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Restricted',
        '-EncodedCommand',
        Buffer.from(command, 'utf16le').toString('base64'),
      ])
    : run('/bin/zsh', ['-c', command])
}

assert.equal(await running(), false, 'The background app is already running')
assert.equal((await install({ [name]: zip, 'BACKGROUND-SHA256SUMS': sums(zip) })).code, 0)
assert.equal(await running(), true, 'The command did not install the background app')
assert.equal((await daemon('uninstall', '--yes')).code, 0)
assert.equal(await running(), false)

// The files of the install above are still in the temporary folder. None of these may start them.
const broken = zip.subarray(0, 1000)
const failures = {
  'a damaged archive': { [name]: broken, 'BACKGROUND-SHA256SUMS': sums(broken) },
  'a wrong checksum': { [name]: zip, 'BACKGROUND-SHA256SUMS': sums(broken) },
  'no checksum file': { [name]: zip },
  'no archive': { 'BACKGROUND-SHA256SUMS': sums(zip) },
}
for (const [what, served] of Object.entries(failures)) {
  assert.notEqual((await install(served)).code, 0, `The command succeeded with ${what}`)
  assert.equal(await running(), false, `The command installed the background app with ${what}`)
  console.log(`Stopped with ${what}`)
}
server.close()
