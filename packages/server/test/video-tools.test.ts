import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, onTestFinished } from 'vitest'
import { findTool } from '../src/video/video-tools.js'

test('Windows uses the bundled executable before other PATH entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'Pitter tools '))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const exe = join(dir, 'ffmpeg.exe')
  writeFileSync(exe, '')
  expect(findTool([dir], 'ffmpeg', 'win32')).toBe(exe)
  expect(findTool([dir], 'ffmpeg', 'darwin')).toBeUndefined()
})
