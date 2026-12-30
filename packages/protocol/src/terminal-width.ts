// Historical attribution in packages/core-runtime/PORTS.md.
type Width = 0 | 1 | 2
type Provider = {
  readonly version: string
  wcwidth(codepoint: number): Width
  charProperties(codepoint: number, preceding: number): number
}
type Terminal = {
  unicode: { register(p: Provider): void; readonly versions: readonly string[]; activeVersion: string }
}

const version = 'pitter-11-zwj'

// xterm stores the join flag in bit zero and the cell width in bits one and two.
// Use the provider state above those bits to remember a pending joiner.
function emojiWidths(base: Provider): Provider {
  const pending = 1 << 3
  return {
    version,
    wcwidth: base.wcwidth.bind(base),
    charProperties(point, previous) {
      const cells = previous & 6
      if (cells && point === 0x200d) return pending | cells | 1
      if (cells && previous >>> 3 === 1 && base.wcwidth(point)) return cells | 1
      return base.charProperties(point, previous)
    },
  }
}

export function measureWideEmoji(terminal: Terminal) {
  const registry = terminal.unicode
  if (!registry.versions.includes(version)) {
    const standard = (terminal as { _core?: { unicodeService?: { _providers?: Record<string, Provider> } } })._core
      ?.unicodeService?._providers?.['11']
    if (!standard) {
      registry.activeVersion = '11'
      return
    }
    registry.register(emojiWidths(standard))
  }
  registry.activeVersion = version
}
