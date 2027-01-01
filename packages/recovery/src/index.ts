import type { Component, ErrorInfo, ReactNode } from 'react'

const areas = [
  'root',
  'panel',
  'screen',
  // Frames around the panels: bars, rails, stage shells and banners.
  'chrome',
  // Dialogs and overlays that open over the app.
  'dialog',
  'left',
  'right',
  'agent',
  'terminal',
  'file',
  'browser',
  'view',
  'room',
  'device',
  'scene',
  'log',
  'space',
  'files',
  'remote-file',
  'db-query',
  'global',
  'rejection',
  'recoverable',
  'caught',
  'uncaught',
] as const
export type Area = (typeof areas)[number]
const names = ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'AggregateError']
const components = [
  'App',
  'MobileApp',
  'Root',
  'AgentPane',
  'FileView',
  'TerminalPane',
  'BrowserPane',
  'DevicePane',
  'RoomView',
  'ViewPane',
  'Screen',
  'WorkPane',
  'SidePanel',
  'Settings',
  'MailPane',
  'Message',
  'Layout',
]
const codes = ['invalid-type', 'out-of-range', 'render-failed', 'unknown']
const allowed = (list: readonly string[], value: unknown, fallback: string) =>
  typeof value === 'string' && list.includes(value) ? value : fallback
const safeVersion = (v: unknown) =>
  typeof v === 'string' && /^v?\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v) ? v : 'development'

// 예외 메시지, 스택, 저장소에서 읽은 값에 포함된 사용자 문자열을 그대로 내보내지 않는다.
function clean(row: Record<string, unknown>) {
  return {
    at: typeof row.at === 'number' && Number.isSafeInteger(row.at) ? row.at : 0,
    version: safeVersion(row.version),
    area: allowed(areas, row.area, 'global'),
    name: allowed(names, row.name, 'Error'),
    message: allowed(codes, row.message, 'unknown'),
    stack: Array.isArray(row.stack)
      ? row.stack
          .slice(0, 4)
          .map((v) => allowed(components, v, ''))
          .filter(Boolean)
      : [],
    retry: row.retry === true,
  }
}
export type Entry = ReturnType<typeof clean>
type Storage = { read(): string | null; write(raw: string): void; clear(): void }
export function localLog(storage: Storage, version: string) {
  let memory: Entry[] | undefined
  function read() {
    if (memory) return memory
    try {
      const data: unknown = JSON.parse(storage.read() ?? '[]')
      if (Array.isArray(data))
        return data
          .slice(-50)
          .filter((row) => row && typeof row === 'object')
          .map(clean)
    } catch {
      // 저장소 접근이 막혔거나 파일이 깨져도 복구 화면은 표시한다.
    }
    return []
  }
  function record(area: Area, error: unknown, info?: { componentStack?: string | null }, retry = false) {
    try {
      const name = error instanceof Error ? error.name : 'Error'
      const stack = Array.from((info?.componentStack ?? '').matchAll(/^\s*at (\w+)(?:\s|$)/gm), (m) => m[1]).filter(
        (n) => n && components.includes(n),
      )
      const message =
        name === 'TypeError'
          ? 'invalid-type'
          : name === 'RangeError'
            ? 'out-of-range'
            : info
              ? 'render-failed'
              : 'unknown'
      const entry = clean({ at: Date.now(), version, area, name, message, stack, retry })
      memory = [...read().slice(-49), entry]
      storage.write(JSON.stringify(memory))
      memory = undefined
    } catch {
      // 디스크 쓰기가 실패하면 메모리에만 보관한다.
    }
  }
  function clear() {
    memory = []
    try {
      storage.clear()
      memory = undefined
      return true
    } catch {
      return false
    }
  }
  return { read, record, clear }
}
export type Log = ReturnType<typeof localLog>
type Props = { children: ReactNode; log: Log; area: Area; fallback: (retry: () => void) => ReactNode }

// 웹과 네이티브가 각각 사용하는 React에서 경계 클래스를 만든다.
export function boundaryFor(Base: typeof Component) {
  return class RecoveryBoundary extends Base<Props, { failed: boolean }> {
    state = { failed: false }
    static getDerivedStateFromError() {
      return { failed: true }
    }
    componentDidCatch(error: Error, info: ErrorInfo) {
      this.props.log.record(this.props.area, error, info)
    }
    retry = () => {
      this.props.log.record(this.props.area, undefined, undefined, true)
      this.setState({ failed: false })
    }
    render() {
      return this.state.failed ? this.props.fallback(this.retry) : this.props.children
    }
  }
}

export { redact } from './redact.js'
export * from './report.js'

type HostState = { state: string; daemon?: { state: string }; verified?: boolean }
export function connectionCounts(hosts: readonly HostState[]) {
  const count = (state: string) => hosts.filter((h) => h.state === state).length
  return {
    connections: {
      connected: count('connected'),
      connecting: count('connecting'),
      disconnected: count('disconnected'),
    },
    daemons: {
      connected: hosts.filter((h) => h.daemon?.state === 'connected').length,
      disconnected: hosts.filter((h) => h.daemon?.state === 'disconnected').length,
    },
    unverified: hosts.filter((h) => h.verified === false).length,
  }
}

export function reportContext(
  version: unknown,
  platform: unknown,
  app: 'desktop' | 'web' | 'mobile',
  remote: boolean,
  area: Area | 'settings',
  log: Log,
  hosts?: readonly HostState[],
  tab?: Area,
) {
  return {
    version: safeVersion(version),
    platform: allowed(['darwin', 'win32', 'linux', 'ios', 'android', 'web'], platform, 'unknown'),
    app: allowed(['desktop', 'web', 'mobile'], app, 'web'),
    remote: remote === true,
    area: allowed([...areas, 'settings'], area, 'global'),
    ...(tab && { tab: allowed(areas, tab, 'global') }),
    errors: log
      .read()
      .slice(-3)
      .map((row) => {
        const { area, name, message, stack, retry } = clean(row)
        return { area, name, message, stack, retry }
      }),
    ...(hosts && connectionCounts(hosts)),
  }
}

export function reportBody(description: string, context: ReturnType<typeof reportContext>) {
  return description + '\n\n### Pitter\n\n```json\n' + JSON.stringify(context, null, 2) + '\n```'
}
