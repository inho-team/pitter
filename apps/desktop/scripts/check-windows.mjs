// Exercise the packaged helpers on a Windows runner without showing a consent prompt.
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const resources = resolve('dist/win-unpacked/resources')
const bridge = join(resources, 'unity/Pitter.EditorBridge')
for (const file of ['package.json', 'Editor/Pitter.EditorBridge.asmdef', 'Editor/BatchEntry.cs']) {
  assert.ok(statSync(join(bridge, file)).isFile(), `Missing Unity bridge file: ${file}`)
}

const node = join(resources, 'node/node.exe')
const video = join(resources, 'video')
const control = JSON.parse(
  execFileSync(join(resources, 'node/pitter-control.exe'), {
    input: '{"op":"info"}\n',
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  }),
)
assert.equal(control.platform, 'win32')
assert.equal(typeof control.locked, 'boolean')
assert.ok(!control.missing.includes('accessibility'))
const supervisor = fork(join(resources, 'node/extension-supervisor.cjs'), ['', node, '-e', 'console.log("started")'], {
  execPath: node,
  silent: true,
  timeout: 15000,
})
let ready = false
let output = ''
supervisor.on('message', (m) => {
  ready = m.type === 'ready'
})
supervisor.stdout.on('data', (data) => {
  output += data
})
supervisor.stderr.pipe(process.stderr)
const [exit] = await once(supervisor, 'close')
assert.equal(exit, 0)
assert.ok(ready)
assert.equal(output.trim(), 'started')

const dir = mkdtempSync(join(tmpdir(), 'Pitter video '))
try {
  cpSync('../../packages/video-engine/examples/hello', dir, { recursive: true })
  const episode = join(dir, 'episode.json')
  const env = { ...process.env, PATH: video + delimiter + process.env.PATH }
  const run = (...args) => execFileSync(join(video, 'vengine.exe'), args, { env, stdio: 'inherit' })
  run('narration', 'draft', episode)
  run('render', episode, '--audio', join(dir, 'draft/audio'))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
