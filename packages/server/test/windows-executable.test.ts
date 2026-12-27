import { expect, test } from 'vitest'
import { windowsExecutable } from '../src/orca/windows-executable.js'

test('finds Windows tools in installation folders and absolute PATH entries', () => {
  const env = {
    ProgramFiles: 'D:/Program Files',
    LOCALAPPDATA: 'D:/Users/테스트/AppData/Local',
    PATH: ';.;tools;E:/My Tools',
  }
  const found = () => true
  expect(windowsExecutable('orca', env, found)).toBe(
    'D:\\Users\\테스트\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.exe',
  )
  expect(windowsExecutable('tailscale', env, found)).toBe('D:\\Program Files\\tailscale\\tailscale.exe')
  expect(windowsExecutable('tailscale', { PATH: env.PATH }, found)).toBe('E:\\My Tools\\tailscale.exe')
  expect(windowsExecutable('tailscale', { PATH: ';.;tools' }, found)).toBeUndefined()
})
