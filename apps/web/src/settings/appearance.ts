import { terminalPalette, xtermTheme } from '../terminal/xterm-theme.js'
import { SKIN_COLORS, type HostSummary, type HostUsage, type PitterSettings } from '@pitter/protocol'

/** 스킨과 테마를 화면 뿌리(html)에 건다. 스킨의 색은 theme/skins.css가 data-skin으로 고른다. */
export function applyAppearance(root: HTMLElement, s: PitterSettings, prefersLight: boolean): void {
  const light = s.theme === 'light' || (s.theme === 'system' && prefersLight)
  root.classList.toggle('reduce-effects', s.reduceVisualEffects)
  root.classList.toggle('light', light)
  root.dataset.skin = s.skin
  root.dataset.chatWidth = s.nativeChatWidth
  // 설치한 앱(PWA)의 상태 표시줄과 데스크톱 창의 바탕도 스킨을 따른다.
  root.ownerDocument
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', SKIN_COLORS[s.skin][light ? 'light' : 'dark'].canvas)
  if (s.appFontFamily === 'default') root.style.removeProperty('--app-family')
  else root.style.setProperty('--app-family', s.appFontFamily + ', system-ui, sans-serif')
  if (s.leftSidebarAppearanceMode === 'tinted') {
    root.style.setProperty(
      '--rail-background',
      `color-mix(in srgb, ${s.leftSidebarTintColor} ${s.leftSidebarTintOpacity * 100}%, var(--panel))`,
    )
  } else if (s.leftSidebarAppearanceMode === 'match-terminal') {
    const { colors } = terminalPalette(s, light && s.terminalUseSeparateLightTheme)
    root.style.setProperty('--rail-background', colors.background ?? xtermTheme(light).background!)
  } else root.style.removeProperty('--rail-background')
  root.style.setProperty('--app-size', s.appFontSize + 'px')
  root.style.setProperty('--code-smoothing', s.codeFontSmoothing === 'native' ? 'auto' : 'antialiased')
  const delta = s.nativeChatContrast - 100
  const mix = 88 + (delta * (delta >= 0 ? 12 : light ? 24 : 32)) / 50
  root.style.setProperty('--chat-body-mix', mix + '%')
  root.style.setProperty('--chat-code-size', s.nativeChatCodeFontSize + 'px')
}

const systemFallbacks = [
  'SF Mono',
  'Menlo',
  'Monaco',
  'Cascadia Mono',
  'Consolas',
  'DejaVu Sans Mono',
  'Liberation Mono',
  'Symbols Nerd Font Mono',
  'MesloLGS Nerd Font',
  'JetBrainsMono Nerd Font',
  'Hack Nerd Font',
  'monospace',
]

export function terminalFontOf(
  s: PitterSettings,
  platform = navigator.platform,
): { fontFamily: string; fontSize: number } {
  const base = "'JetBrains Mono', ui-monospace, monospace"
  // WebKit에서는 대체 글꼴의 순서가 한글과 전각 문장 부호의 모양에도 영향을 준다.
  const primary = platform.startsWith('Win')
    ? 'Cascadia Mono'
    : platform.startsWith('Linux')
      ? 'DejaVu Sans Mono'
      : 'SF Mono'
  const first = primary === 'Cascadia Mono' ? [primary, 'Consolas'] : [primary]
  const system = [...first, ...systemFallbacks.filter((name) => !first.includes(name))]
    .map((name) => (name.includes(' ') ? `'${name}'` : name))
    .join(', ')
  return {
    fontFamily:
      s.terminalFont === 'system'
        ? system
        : s.terminalFont === 'jetbrains'
          ? base
          : (s.terminalFont === 'd2coding' ? 'D2Coding' : s.terminalFont) + ', ' + base,
    fontSize: s.terminalSize,
  }
}

/** 막대 색(4.9절): 80% 이상 빨강, 60% 이상 노랑, 그 밑 초록. */
export function barColor(pct: number): string {
  return pct >= 80 ? 'var(--need)' : pct >= 60 ? 'var(--hash)' : 'var(--green)'
}

export const clampPercent = (pct: number): number => Math.min(100, Math.max(0, Math.round(pct)))

/** The engine closest to its limit, once it has used 90% or more of any window. */
export function nearLimit(usage: HostUsage | undefined) {
  const full = (usage?.engines ?? [])
    .filter((e) => e.status === 'ok' && e.windows.length)
    .map((e) => ({ engine: e.engine, percent: clampPercent(Math.max(...e.windows.map((w) => w.usedPercent))) }))
    .filter((e) => e.percent >= 90)
  return full.sort((a, b) => b.percent - a.percent)[0]
}

/** 상태 표시줄이 보여 줄 기기: 이 컴퓨터, 없거나 못 읽었으면 처음 연결된 기기. */
export function primaryUsage(hosts: HostSummary[], byHost: Record<string, HostUsage | Error>): HostUsage | undefined {
  const ok = (h: HostSummary) => {
    const u = byHost[h.id]
    return u && !(u instanceof Error) ? u : undefined
  }
  const local = hosts.find((h) => h.isLocal)
  return (local && ok(local)) ?? hosts.map(ok).find((u) => u !== undefined)
}

export const FONTS: { font: PitterSettings['terminalFont']; label: string }[] = [
  { font: 'system', label: 'System' },
  { font: 'jetbrains', label: 'JetBrains Mono' },
  { font: 'd2coding', label: 'D2Coding' },
  { font: 'Menlo', label: 'Menlo' },
  { font: 'Consolas', label: 'Consolas' },
  { font: 'monospace', label: 'monospace' },
]

/** Font of the chat text and composer. compact is the phone composer: iOS Safari zooms the page into a field under 16px. */
export function chatFontOf(settings: PitterSettings, compact = false) {
  const font = chatFamily(settings)
  const fontSize = compact ? Math.max(16, font.fontSize) : font.fontSize
  // A ratio would give each small size its own fractional line height. 13px text gets 20px.
  return { ...font, fontSize, lineHeight: Math.round(fontSize * settings.nativeChatLineHeight) + 'px' }
}

function chatFamily(settings: PitterSettings) {
  if (settings.nativeChatMatchTerminalInterface) return terminalFontOf(settings)
  const family = settings.nativeChatFontFamily
  return {
    fontFamily:
      family === 'terminal'
        ? terminalFontOf(settings).fontFamily
        : family === 'default'
          ? "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif"
          : family + ', system-ui, sans-serif',
    fontSize: settings.nativeChatFontSize,
  }
}
