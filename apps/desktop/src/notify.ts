// macOS notifications. Called by the server's notifier. The server filters session alerts by the focused screen.
export type DesktopAlertDeps = {
  focused(): boolean
  show(n: { title: string; body: string }, onClick: () => void): void
  open(target?: string): void
}

export function desktopAlerts(
  d: DesktopAlertDeps,
): (a: { title: string; body: string; tag: string; sessionAlert?: boolean }) => void {
  return (a) => {
    if (!a.sessionAlert && d.focused()) return
    const target = /^ci-([0-9a-f]{64})-/.exec(a.tag)?.[1]
    d.show({ title: a.title, body: a.body }, () => d.open(target))
  }
}
