import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import type { Display } from './voice-session.js'

export function voiceHud(here: string, ko: boolean) {
  const labels: Record<Display, string> = ko
    ? {
        starting: '마이크를 준비하고 있습니다. · Esc',
        listening: '듣고 있습니다. · Esc',
        finishing: '글로 바꾸고 있습니다. · Esc',
        review: '단축키를 다시 누르면 입력합니다. · Esc',
        draftReview: '단축키를 다시 누르면 비서 초안에 추가합니다. Esc로 취소합니다.',
        drafted: '비서 초안에 추가했습니다. 전송하지 않았습니다.',
        draftFailed: '비서 초안에 추가하지 못했습니다. 연결과 전송 상태를 확인하세요.',
        copied: '입력할 수 없어 클립보드에 복사했습니다.',
        failed: '받아쓰지 못했습니다. 설정과 마이크를 확인하세요.',
        setup: '음성 설정에서 사용할 모델을 확인하세요.',
        permissions:
          process.platform === 'win32'
            ? 'Windows 설정에서 마이크 액세스를 허용하세요.'
            : '시스템 설정에서 손쉬운 사용과 마이크를 허용하세요.',
        inserted: '입력했습니다. 단축키로 실행을 취소할 수 있습니다.',
      }
    : {
        starting: 'Preparing microphone · Esc',
        listening: 'Listening · Esc',
        finishing: 'Transcribing · Esc',
        review: 'Press the shortcut again to insert · Esc',
        draftReview: 'Press the shortcut again to add to the assistant draft · Esc to cancel',
        drafted: 'Added to the assistant draft. Nothing was sent.',
        draftFailed: 'Could not add to the assistant draft. Check the connection and pending messages.',
        copied: 'Could not insert. Copied to clipboard.',
        failed: 'Dictation failed. Check settings and microphone.',
        setup: 'Check your model in dictation settings.',
        permissions:
          process.platform === 'win32'
            ? 'Allow microphone access in Windows settings.'
            : 'Allow Accessibility and microphone in system settings.',
        inserted: 'Inserted. Use Undo to revert.',
      }
  let hud: BrowserWindow | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: unknown
  function hide() {
    hud?.destroy()
    hud = undefined
    latest = undefined
  }
  return (state?: Display, preview = '', level = 0) => {
    clearTimeout(timer)
    if (!state) return hide()
    const review = state === 'review' || state === 'draftReview'
    if (review) hide()
    latest = { label: labels[state], preview, level }
    if (!hud) {
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      const width = Math.min(440, area.width)
      const w = new BrowserWindow({
        width,
        height: review ? Math.min(360, area.height) : 124,
        x: Math.round(area.x + (area.width - width) / 2),
        y: area.y + Math.max(0, area.height - (review ? 410 : 175)),
        show: false,
        frame: false,
        focusable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        backgroundColor: '#17202c',
        webPreferences: { sandbox: true, contextIsolation: true, preload: join(here, 'voice-preload.cjs') },
      })
      hud = w
      w.setIgnoreMouseEvents(!review)
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
      w.setContentProtection(true)
      w.webContents.once('did-finish-load', () => {
        if (hud === w) {
          w.webContents.send('voice-hud', latest)
          w.showInactive()
        }
      })
      void w
        .loadURL(
          'data:text/html;charset=utf-8,' +
            encodeURIComponent(
              '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{font:14px system-ui;color:white;margin:15px;overflow:auto}meter{width:100%}div{overflow-wrap:anywhere;white-space:pre-wrap}</style><strong></strong><meter></meter><div></div>',
            ),
        )
        .catch(() => {
          if (hud === w) hide()
        })
    } else if (!hud.webContents.isLoading()) hud.webContents.send('voice-hud', latest)
    if (!['starting', 'listening', 'finishing', 'review', 'draftReview'].includes(state)) timer = setTimeout(hide, 3200)
  }
}
