import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'

export type TrayHost = { name: string; state: string }

export async function trayHosts(url: string | undefined, sessionToken: string): Promise<TrayHost[]> {
  if (!url) return []
  const res = await fetch(`${url}/api/v1/hosts`, {
    signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${sessionToken}` },
  })
  return (await res.json()) as TrayHost[]
}

type TrayOptions = {
  iconPath: string
  ko: boolean
  voice?: { enabled(): boolean; toggle(): boolean } | undefined
  open(): void
  quit(): void
  /** If absent, the device list is not shown (remote desktop). */
  hosts?: () => Promise<TrayHost[]>
  update?: (() => void) | undefined
  modeItems?: MenuItemConstructorOptions[]
  changeServer?: () => void
}

/** Entries of the menu bar icon. */
export function trayTemplate(opts: Omit<TrayOptions, 'iconPath'>, hosts: TrayHost[]): MenuItemConstructorOptions[] {
  const L = (k: string, e: string) => (opts.ko ? k : e)
  const stateLabel = (s: string) =>
    s === 'connected'
      ? L('연결됨', 'Connected')
      : s === 'connecting'
        ? L('연결 중', 'Connecting')
        : L('연결 끊김', 'Disconnected')
  return [
    { label: L('Pitter 열기', 'Open Pitter'), click: opts.open },
    ...(opts.voice
      ? [
          {
            type: 'checkbox' as const,
            label: L('전역 받아쓰기', 'Global dictation'),
            checked: opts.voice.enabled(),
            click: () => {
              if (!opts.voice?.toggle()) opts.open()
            },
          },
        ]
      : []),
    ...(opts.update ? [{ label: L('업데이트 확인…', 'Check for Updates…'), click: opts.update }] : []),
    ...(opts.modeItems ?? []),
    ...(opts.changeServer
      ? [{ label: L('Pitter 서버 바꾸기…', 'Change Pitter Server…'), click: opts.changeServer }]
      : []),
    { type: 'separator' },
    ...(!opts.hosts
      ? []
      : hosts.length === 0
        ? [{ label: L('연결한 기기 없음', 'No devices'), enabled: false }]
        : hosts.map((h) => ({
            label: `${h.state === 'connected' ? '●' : '○'} ${h.name} — ${stateLabel(h.state)}`,
            enabled: false,
          }))),
    ...(opts.hosts ? [{ type: 'separator' as const }] : []),
    { label: L('종료', 'Quit'), click: opts.quit },
  ]
}

/** Menu bar icon. The app stays here after its window closes (design 5.2). Device state is read every 5 seconds. */
export function createTray(opts: TrayOptions): { destroy(): void } {
  const tray = new Tray(nativeImage.createFromPath(opts.iconPath))
  tray.setToolTip('Pitter')
  const render = (hosts: TrayHost[]) =>
    !tray.isDestroyed() && tray.setContextMenu(Menu.buildFromTemplate(trayTemplate(opts, hosts)))
  const list = opts.hosts
  const refresh = () =>
    list
      ? list()
          .then(render)
          .catch(() => render([]))
      : render([])
  render([])
  void refresh()
  const timer = list || opts.voice ? setInterval(() => void refresh(), 5000) : undefined
  return {
    destroy() {
      clearInterval(timer)
      tray.destroy()
    },
  }
}
