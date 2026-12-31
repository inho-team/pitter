import { app, BrowserWindow } from 'electron'

/** What the start window tells the user. progress is a percentage. */
export type SplashStep =
  { step: 'starting' | 'checking' | 'installing' } | { step: 'downloading'; version: string; progress: number }

/** Starting goes on after this even if the start window has not appeared yet. */
const SHOWN_MS = 500

export function splashText(ko: boolean, s: SplashStep): { text: string; progress?: number; skip?: string } {
  const skip = ko ? '건너뛰고 열기' : 'Skip and open'
  switch (s.step) {
    case 'starting':
      return { text: ko ? 'Pitter 시작 중…' : 'Starting Pitter…' }
    case 'checking':
      return { text: ko ? '업데이트 확인 중…' : 'Checking for updates…', skip }
    case 'downloading':
      return {
        text: ko
          ? `새 버전 ${s.version} 다운로드 중… ${s.progress}%`
          : `Downloading version ${s.version}… ${s.progress}%`,
        progress: s.progress,
        skip,
      }
    case 'installing':
      return { text: ko ? '업데이트 적용 후 다시 시작하는 중…' : 'Installing the update and restarting…', skip }
  }
}

export type Splash = ReturnType<typeof openSplash>

/**
 * Opens the small window shown while Pitter starts. page builds the address of splash.html with a query.
 * Tests keep it hidden.
 */
export function openSplash(page: (query: Record<string, string>) => string, ko: boolean, hidden: boolean) {
  const w = new BrowserWindow({
    width: 600,
    height: 338,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'Pitter',
    backgroundColor: '#0d1320',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const skips: (() => void)[] = []
  const skip = () => skips.splice(0).forEach((run) => run())
  const shown = new Promise<void>((done) => {
    const timer = setTimeout(done, SHOWN_MS)
    const finish = () => {
      clearTimeout(timer)
      done()
    }
    w.once('ready-to-show', () => {
      if (!hidden) w.show()
      finish()
    })
    w.once('closed', finish)
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.webContents.on('did-navigate-in-page', (_e, url) => {
    if (url.endsWith('#skip')) skip()
  })
  // Closing the start window means the user does not want to wait for the update.
  w.once('closed', skip)
  const { text } = splashText(ko, { step: 'starting' })
  void w
    .loadURL(page({ lang: ko ? 'ko' : 'en', version: `v${app.getVersion()}`, text }))
    .catch(() => console.warn('[pitter] Could not show the start window'))
  return {
    /** Resolves once the window is on screen, or soon after if it is slow. */
    shown,
    show(step: SplashStep) {
      if (w.isDestroyed()) return
      void w.webContents.executeJavaScript(`show(${JSON.stringify(splashText(ko, step))})`).catch(() => {})
    },
    /** Runs once if the user chooses not to wait. */
    onSkip: (run: () => void) => void skips.push(run),
    focus: () => {
      if (!w.isDestroyed() && w.isVisible()) w.focus()
    },
    close: () => {
      skips.length = 0
      if (!w.isDestroyed()) w.destroy()
    },
  }
}
