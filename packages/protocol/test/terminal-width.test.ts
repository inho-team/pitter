import { describe, expect, it } from 'vitest'
import { measureWideEmoji } from '../src/index.js'

type Unicode = Parameters<typeof measureWideEmoji>[0]['unicode']
type Provider = Parameters<Unicode['register']>[0]
describe('terminal-width.ts', () => {
  it('falls back to Unicode 11 without access to internal providers', () => {
    const unicode = {
      versions: ['11'],
      activeVersion: '6',
      register() {
        throw new Error('unexpected registration')
      },
    }
    measureWideEmoji({ unicode })
    expect(unicode.activeVersion).toBe('11')
  })
  it('joins a ZWJ sequence into a single wide cell and registers only once', () => {
    const base: Provider = {
      version: '11',
      wcwidth(c) {
        return c === 0x200d ? 0 : c < 128 ? 1 : 2
      },
      charProperties(c) {
        return this.wcwidth(c) << 1
      },
    }
    const registered: Provider[] = []
    const versions = ['11']
    const unicode: Unicode = {
      versions,
      activeVersion: '11',
      register(provider) {
        registered.push(provider)
        versions.push(provider.version)
      },
    }
    const terminal = { unicode, _core: { unicodeService: { _providers: { '11': base } } } }
    measureWideEmoji(terminal)
    measureWideEmoji(terminal)
    expect(registered).toHaveLength(1)
    const provider = registered[0]!
    expect(provider.version).toBe('pitter-11-zwj')
    expect(unicode.activeVersion).toBe(provider.version)
    expect(provider.wcwidth(65)).toBe(1)
    function width(text: string) {
      let preceding = 0
      let cells = 0
      for (const char of text) {
        const props = provider.charProperties(char.codePointAt(0)!, preceding)
        if (props & 1) cells -= (preceding >> 1) & 3
        cells += (props >> 1) & 3
        preceding = props
      }
      return cells
    }
    expect(width('👩‍💻')).toBe(2)
    expect(width('👩💻')).toBe(4)
    expect(width('👨‍👩‍👧‍👦A')).toBe(3)
    expect(width('한')).toBe(2)
    expect(width('A')).toBe(1)
    expect(width('\u200dA')).toBe(1)
  })
})
