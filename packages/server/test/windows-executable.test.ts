import { expect, test } from 'vitest'
import { windowsExecutable } from '../src/remote/windows-executable.js'

test('finds Windows tools in installation folders and absolute PATH entries', () => {
  const env = {
    ProgramFiles: 'D:/Program Files',
    LOCALAPPDATA: 'D:/Users/테스트/AppData/Local',
    PATH: ';.;tools;E:/My Tools',
  }
  const found = () => true
  expect(windowsExecutable('tailscale', env, found)).toBe('D:\\Program Files\\tailscale\\tailscale.exe')
  expect(windowsExecutable('cloudflared', { PATH: env.PATH }, found)).toBe('E:\\My Tools\\cloudflared.exe')
  expect(windowsExecutable('cloudflared', { PATH: ';.;tools' }, found)).toBeUndefined()
})
