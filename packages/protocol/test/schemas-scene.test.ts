import { describe, expect, it } from 'vitest'
import {
  sceneBytes,
  sceneCanonical,
  SceneRefused,
  checkSceneFiles,
  SceneManifest,
  SceneFiles,
  CliSceneSave,
  CliSceneSource,
  CliSceneSaved,
  CliSceneShot,
} from '../src/index.js'

const manifest = { kit: 1, name: 'demo', title: 'City' }
const json = btoa(JSON.stringify(manifest))
const files = { 'scene.json': json, 'main.js': btoa('start()') }
const token = btoa('sk-' + 'a'.repeat(20))
describe('scene.ts schemas', () => {
  it('SceneManifest restricts kit version and density', () => {
    expect(SceneManifest.safeParse({ ...manifest, snow: 2, people: 0 }).success).toBe(true)
    expect(SceneManifest.safeParse({ ...manifest, kit: 2 }).success).toBe(false)
    expect(SceneManifest.safeParse({ ...manifest, snow: 2.01 }).success).toBe(false)
    expect(SceneManifest.safeParse({ ...manifest, people: -1 }).success).toBe(false)
  })
  const place = { id: 'city', start: [-5000, 5000, 360] }
  it('SceneManifest bounds initial view coordinates', () => {
    expect(SceneManifest.safeParse({ ...manifest, place }).success).toBe(true)
    expect(SceneManifest.safeParse({ ...manifest, place: { ...place, start: [0, 5001] } }).success).toBe(false)
    expect(SceneManifest.safeParse({ ...manifest, place: { ...place, start: [0, 0, 361] } }).success).toBe(false)
  })
  it('SceneFiles requires base64', () => {
    expect(SceneFiles.safeParse(files).success).toBe(true)
    expect(SceneFiles.safeParse({ 'main.js': '%%%' }).success).toBe(false)
  })
  it('CliSceneSave only accepts files', () => {
    expect(CliSceneSave.safeParse({ files }).success).toBe(true)
    expect(CliSceneSave.safeParse({ files, extra: true }).success).toBe(false)
  })
  it('CliSceneSource requires a valid name', () => {
    expect(CliSceneSource.safeParse({ name: 'demo', n: 1, files }).success).toBe(true)
    expect(CliSceneSource.safeParse({ name: 'Demo', n: 1, files }).success).toBe(false)
  })
  const version = { n: 1, hash: 'a', title: 'City', files: 2, bytes: 10, at: 1 }
  const scene = { name: 'demo', versions: [version], createdAt: 1 }
  it('CliSceneSaved requires at least one version', () => {
    expect(CliSceneSaved.safeParse({ scene, n: 1, same: false }).success).toBe(true)
    expect(CliSceneSaved.safeParse({ scene: { ...scene, versions: [] }, n: 1, same: false }).success).toBe(false)
  })
  const view = { x: 0, z: 0, heading: -360, pitch: -80, height: 1000 }
  it('CliSceneShot bounds camera height and pitch', () => {
    expect(CliSceneShot.safeParse({ view }).success).toBe(true)
    expect(CliSceneShot.safeParse({ view: { ...view, pitch: 51 } }).success).toBe(false)
    expect(CliSceneShot.safeParse({ view: { ...view, height: 0 } }).success).toBe(false)
  })
})
describe('scene.ts folder validation', () => {
  it('counts decoded bytes for all padding lengths', () => {
    expect(sceneBytes({ a: 'YQ==' })).toBe(1)
    expect(sceneBytes({ b: 'YWI=' })).toBe(2)
    expect(sceneBytes({ c: 'YWJj' })).toBe(3)
    expect(sceneBytes({ a: 'YQ==', b: 'YWI=', c: 'YWJj' })).toBe(6)
  })
  it('returns the manifest and hashes independently of order', () => {
    expect(checkSceneFiles(files)).toEqual(manifest)
    expect(sceneCanonical(files)).toBe(sceneCanonical({ 'main.js': files['main.js'], 'scene.json': json }))
    expect(sceneCanonical(files)).not.toBe(sceneCanonical({ ...files, 'main.js': '' }))
  })
  it('limits a scene to 64 files', () => {
    const full = { ...files, ...Object.fromEntries(Array.from({ length: 62 }, (_, n) => [n + '.png', 'AA=='])) }
    expect(checkSceneFiles(full)).toEqual(manifest)
    expect(() => checkSceneFiles({ ...full, 'more.jpg': 'AA==' })).toThrow(/64 files/)
  })
  it('counts binary assets toward the 20 MiB limit', () => {
    const remaining = 20 * 1024 * 1024 - sceneBytes(files)
    const binary = 'AAAA'.repeat(Math.floor(remaining / 3)) + btoa('a'.repeat(remaining % 3))
    const full = { ...files, 'mesh.glb': binary }
    expect(checkSceneFiles(full)).toEqual(manifest)
    expect(() => checkSceneFiles({ ...full, 'a.png': 'AA==' })).toThrow(/20MB/)
  })
  it.each<[Record<string, string>, RegExp]>([
    [{}, /is missing/],
    [{ 'scene.json': btoa('{') }, /not JSON/],
    [{ 'scene.json': btoa('{}') }, /Check kit/],
    [{ 'scene.json': btoa(JSON.stringify({ ...manifest, extra: 1 })) }, /unknown fields: extra/],
    [{ ...files, 'MAIN.js': '' }, /differ only in case/],
    [{ ...files, 'a.svg': '' }, /type not allowed/],
    [{ ...files, 'a.html': '' }, /type not allowed/],
    [{ ...files, '../a.js': '' }, /Path not allowed/],
    [{ ...files, 'bad.js': '/w==' }, /UTF-8/],
    [{ ...files, 'secret.json': token }, /token or key/],
    [{ ...files, 'secret.js': token }, /token or key/],
  ])('refuses invalid scene %#', (input, reason) => {
    const check = () => checkSceneFiles(input)
    expect(check).toThrow(SceneRefused)
    expect(check).toThrow(reason)
  })
})
