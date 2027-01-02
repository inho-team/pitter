import { join } from 'node:path'
import { expect, test } from 'vitest'
import { localData, windowsUser } from '../src/env.js'

test('app data stays under the home folder when LOCALAPPDATA is empty or missing', () => {
  for (const env of [{}, { LOCALAPPDATA: '' }]) {
    expect(localData(env, 'win32', 'home')).toBe(join('home', 'AppData', 'Local'))
    expect(localData(env, 'darwin', 'home')).toBe(join('home', 'Library/Application Support'))
    expect(localData(env, 'linux', 'home')).toBe(join('home', '.local/share'))
  }
  expect(localData({ LOCALAPPDATA: 'set' }, 'win32', 'home')).toBe('set')
})

test('the Windows user needs both the domain and the name', () => {
  expect(windowsUser({ USERDOMAIN: 'PC', USERNAME: 'me' })).toBe('PC\\me')
  expect(windowsUser({ USERDOMAIN: 'PC' })).toBeUndefined()
  expect(windowsUser({ USERDOMAIN: '', USERNAME: 'me' })).toBeUndefined()
})
