import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { gpuDesktop } from '../src/video/gpu-desktop.js'

const clip = { kind: 'clip', visual: 'City', motion: 'Pan', character: false, seed: 42 } as const
function worker(packaged = false) {
  const root = mkdtempSync(join(tmpdir(), 'gpu-test-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'video', 'worker.json')
  mkdirSync(join(root, 'video'))
  const host = '11111111-1111-4111-8111-111111111111'
  const logs: string[] = []
  const node = packaged ? join(root, 'bundled node') : undefined
  if (node) symlinkSync(process.execPath, node)
  const load = () => gpuDesktop(root, root, undefined, (m) => logs.push(m), node)
  const out = join(root, 'result.mp4')
  const setup = () => {
    writeFileSync(file, JSON.stringify({ host, name: 'Test', worktreeId: 'test-id' }))
    writeFileSync(
      join(root, 'pitter.mjs'),
      `
 import {readFileSync,writeFileSync,existsSync} from 'node:fs'
 import {createHash} from 'node:crypto'
 const args=process.argv.slice(2)
 writeFileSync(new URL(args.includes('--cancel') ? 'cancel.json' : 'run.json', import.meta.url),
   JSON.stringify({node:process.argv0, electron:process.env.ELECTRON_RUN_AS_NODE}))
 if(args.includes('--cancel'))console.log(JSON.stringify({status:'cancelled'}))
 else{
 const out=args[args.indexOf('--out')+1]
 const data=readFileSync(args[2])
 const spec=JSON.parse(data)
 if(args[4]!=='${host}'||args[6]!=='test-id'||process.env.PITTER_CONNECTION)throw Error('wrong target')
 writeFileSync(out,data)
 if(spec.seed===1) {
 const deadline=Date.now()+5000
 while(!existsSync(process.env.PITTER_VIDEO_STOP)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10))
 }
 console.log(JSON.stringify({out,sha256:spec.seed===2?'0'.repeat(64):createHash('sha256').update(data).digest('hex')}))
 }`,
    )
    return load()!
  }
  const launcher = (action: string) => JSON.parse(readFileSync(join(root, action + '.json'), 'utf8'))
  return { file, logs, load, out, setup, launcher, node }
}

test('desktop requires local worker configuration and verifies the returned file', async () => {
  const { file, load, logs, out, setup } = worker()
  expect(load()).toBeUndefined()
  writeFileSync(file, '{}')
  expect(load()).toBeUndefined()
  expect(logs[0]).toMatch(/disabled/)
  const gpu = setup()
  await gpu.run(clip, out, new AbortController().signal)
  expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(clip)
  await expect(gpu.run({ ...clip, seed: 2 }, out, new AbortController().signal)).rejects.toThrow(/verified result/)
})

test('aborting a running clip requests cancellation and discards a late receipt', async () => {
  // Node preserves the launcher path in argv0. Windows symlinks may require elevation.
  const { setup, logs, out, launcher, node } = worker(process.platform !== 'win32')
  const controller = new AbortController()
  const result = expect(setup().run({ ...clip, seed: 1 }, out, controller.signal)).rejects.toThrow(/verified result/)
  await vi.waitFor(() => expect(existsSync(out)).toBe(true), { timeout: 4000 })
  controller.abort()
  await result
  expect(logs).toContain('GPU cancellation: cancelled')
  expect(launcher('run')).toEqual({ node: node ?? process.execPath })
  expect(launcher('cancel')).toEqual({ node: node ?? process.execPath })
})
