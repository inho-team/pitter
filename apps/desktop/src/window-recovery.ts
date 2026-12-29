import type { BrowserWindow, Dialog } from 'electron'

type Recovery = {
  quitting: () => boolean
  ask: (crashed: boolean, signal: AbortSignal) => Promise<boolean>
  quit: () => void
  warn: (message: string) => void
}

export function watchWindow(win: BrowserWindow, actions: Recovery) {
  const contents = win.webContents
  let retried = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let prompt: AbortController | undefined
  let crashed = false
  const active = () => !actions.quitting() && !win.isDestroyed() && !contents.isDestroyed()
  function clear() {
    clearTimeout(timer)
    timer = undefined
    prompt?.abort()
    prompt = undefined
  }
  async function ask(failed: boolean) {
    if (!active() || prompt) return
    const current = new AbortController()
    prompt = current
    try {
      const reload = await actions.ask(failed, current.signal)
      if (!active() || current.signal.aborted) return
      if (reload) contents.reload()
      else if (failed) actions.quit()
    } catch {
      if (!current.signal.aborted) actions.warn('Window recovery dialog failed')
    } finally {
      if (prompt === current) prompt = undefined
    }
  }
  contents.on('render-process-gone', (_, details) => {
    if (!active() || details.reason === 'clean-exit') return
    clear()
    actions.warn('Main window renderer stopped: ' + details.reason)
    crashed = true
    if (retried) void ask(true)
    else {
      retried = true
      contents.reload()
    }
  })
  contents.on('did-finish-load', () => {
    crashed = false
    clear()
  })
  win.on('unresponsive', () => {
    if (!active() || crashed || timer || prompt) return
    timer = setTimeout(() => {
      timer = undefined
      void ask(false)
    }, 5000)
  })
  win.on('responsive', () => {
    if (!crashed) clear()
  })
  win.on('closed', clear)
}

type ExitActions = {
  flush: () => Promise<void> | undefined
  close: () => Promise<void>
  finish: (forced: boolean) => void
  warn: (message: string) => void
}

export function boundedQuit(actions: ExitActions) {
  let state: 'idle' | 'closing' | 'done' = 'idle'
  return (event: { preventDefault(): void }) => {
    if (state === 'done') return
    event.preventDefault()
    if (state === 'closing') return
    state = 'closing'
    const timer = setTimeout(() => {
      state = 'done'
      actions.warn('Desktop shutdown exceeded five seconds')
      actions.finish(true)
    }, 5000)
    void Promise.resolve()
      .then(actions.flush)
      .catch(() => actions.warn('Browser flush failed'))
      .then(() => (state === 'closing' ? actions.close() : undefined))
      .catch(() => actions.warn('Server close failed'))
      .then(() => {
        if (state !== 'closing') return
        clearTimeout(timer)
        state = 'done'
        // Electron ignores quit while handling the first event.
        setTimeout(() => actions.finish(false), 0)
      })
  }
}

export async function askRecovery(
  dialog: Pick<Dialog, 'showMessageBox'>,
  w: BrowserWindow,
  korean: boolean,
  crashed: boolean,
  signal: AbortSignal,
) {
  const { response } = await dialog.showMessageBox(w, {
    type: 'warning',
    signal,
    message: crashed
      ? korean
        ? '화면을 표시할 수 없어요. 다시 열까요?'
        : 'This window stopped working. Reopen it?'
      : korean
        ? '창이 응답하지 않아요. 다시 불러올까요?'
        : 'This window is not responding. Reload it?',
    detail: korean ? '저장하지 않은 내용은 사라질 수 있어요.' : 'You may lose unsaved changes.',
    buttons: crashed
      ? korean
        ? ['다시 열기', '종료']
        : ['Reopen', 'Quit']
      : korean
        ? ['다시 불러오기', '기다리기']
        : ['Reload', 'Wait'],
    defaultId: crashed ? 0 : 1,
    cancelId: 1,
  })
  return response === 0
}
