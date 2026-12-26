// macOS notifications. Called by the server's notifier. The server filters session alerts by the focused screen.
export type DesktopAlertDeps = {
  focused(): boolean
  show(n: { title: string; body: string }, onClick: () => void): void
  open(): void
}

export function desktopAlerts(
  d: DesktopAlertDeps,
): (a: { title: string; body: string; tag: string; sessionAlert?: boolean }) => void {
  return (a) => {
    if (!a.sessionAlert && d.focused()) return
    d.show({ title: a.title, body: a.body }, d.open)
  }
}
