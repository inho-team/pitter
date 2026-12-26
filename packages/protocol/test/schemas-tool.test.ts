import { describe, expect, it } from 'vitest'
import {
  safeToolPath,
  checkToolFiles,
  looksSecret,
  ToolRefused,
  toolCanonical,
  ToolName,
  ToolRef,
  ToolManifest,
  CliToolSave,
  BotToolAction,
} from '../src/index.js'

const manifest = { name: 'demo', description: 'Demo', run: ['node', 'run.js'] }
const json = JSON.stringify(manifest)
const files = { 'tool.json': json, 'run.js': 'run()' }
const token = 'sk-' + 'a'.repeat(20)
describe('bot-tool.ts names and manifests', () => {
  it('ToolName limits lowercase tool names', () => {
    expect(ToolName.safeParse('a'.repeat(40)).success).toBe(true)
    expect(ToolName.safeParse('a'.repeat(41)).success).toBe(false)
    expect(ToolName.safeParse('Demo').success).toBe(false)
    expect(ToolName.safeParse('1demo').success).toBe(false)
  })
  it('ToolRef allows an eight digit lowercase hex suffix', () => {
    expect(ToolRef.safeParse('demo@1234abcd').success).toBe(true)
    expect(ToolRef.safeParse('demo@1234abc').success).toBe(false)
    expect(ToolRef.safeParse('demo@1234ABCD').success).toBe(false)
  })
  it('ToolManifest requires a program name', () => {
    expect(ToolManifest.safeParse(manifest).success).toBe(true)
    expect(ToolManifest.safeParse({ ...manifest, run: [] }).success).toBe(false)
    expect(ToolManifest.safeParse({ ...manifest, run: ['./run'] }).success).toBe(false)
    expect(ToolManifest.safeParse({ ...manifest, run: ['node', 'a\nb'] }).success).toBe(false)
  })
  it('CliToolSave requires text contents', () => {
    expect(CliToolSave.safeParse({ me: 'bot', files }).success).toBe(true)
    expect(CliToolSave.safeParse({ me: 'bot', files: { 'tool.json': 123 } }).success).toBe(false)
  })
  const approval = { kind: 'approve', id: 'a', n: 1, hash: 'a'.repeat(64) }
  it('BotToolAction pins approval to a version and hash', () => {
    expect(BotToolAction.safeParse(approval).success).toBe(true)
    expect(BotToolAction.safeParse({ ...approval, n: 0 }).success).toBe(false)
    expect(BotToolAction.safeParse({ ...approval, hash: 'a'.repeat(63) }).success).toBe(false)
  })
  it('permits five levels and up to 64 characters per segment', () => {
    expect(safeToolPath('a/b/c/d/' + 'x'.repeat(64))).toBe(true)
    expect(safeToolPath(['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(30)].join('/'))).toBe(true)
  })
  it.each([
    '..',
    'a/../b',
    '/absolute',
    'a//b',
    'dir\\file',
    'a'.repeat(65),
    'a.',
    'a/b/c/d/e/f',
    'x\0y',
    ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(31)].join('/'),
  ])('rejects path %s', (path) => {
    expect(safeToolPath(path)).toBe(false)
  })
  it.each([
    token,
    'ghp_' + 'a'.repeat(30),
    'AKIA' + 'A'.repeat(16),
    '-----BEGIN PRIVATE KEY-----',
    '-----BEGIN RSA PRIVATE KEY-----',
    'github_pat_' + 'a'.repeat(20),
    'xoxb-' + 'a'.repeat(10),
  ])('detects token shape %#', (value) => {
    expect(looksSecret('value=' + value)).toBe(true)
  })
  it('does not treat short placeholders as secrets', () => {
    expect(looksSecret(token.slice(0, -1))).toBe(false)
    expect(looksSecret('ghp_' + 'a'.repeat(29))).toBe(false)
  })
})
describe('bot-tool.ts folder validation', () => {
  it('returns the manifest and canonicalizes paths without losing content', () => {
    expect(checkToolFiles(files)).toEqual(manifest)
    expect(toolCanonical(files)).toBe(toolCanonical({ 'run.js': 'run()', 'tool.json': json }))
    expect(toolCanonical(files)).not.toBe(toolCanonical({ ...files, 'run.js': 'other()' }))
  })
  it('counts UTF-8 bytes across files', () => {
    const text = '한' + 'x'.repeat(256 * 1024 - json.length - 3)
    expect(checkToolFiles({ ...files, 'run.js': text })).toEqual(manifest)
    expect(() => checkToolFiles({ ...files, 'run.js': text + 'x' })).toThrow(/256KB/)
  })
  it('limits a folder to 32 files including its manifest', () => {
    const full = { ...files, ...Object.fromEntries(Array.from({ length: 30 }, (_, n) => [n + '.js', ''])) }
    expect(checkToolFiles(full)).toEqual(manifest)
    expect(() => checkToolFiles({ ...full, 'more.js': '' })).toThrow(/32 files/)
  })
  it.each<[Record<string, string>, RegExp]>([
    [{}, /is missing/],
    [{ 'tool.json': '{' }, /not JSON/],
    [{ 'tool.json': '{}' }, /Check name/],
    [{ ...files, 'A.js': '', 'a.js': '' }, /differ only in case/],
    [{ ...files, 'bad.js': 'a\0b' }, /Not a text file/],
    [{ ...files, '../bad.js': '' }, /Path not allowed/],
    [{ ...files, 'run.js': token }, /token or key/],
  ])('refuses invalid folder %#', (input, reason) => {
    const check = () => checkToolFiles(input)
    expect(check).toThrow(ToolRefused)
    expect(check).toThrow(reason)
  })
})
