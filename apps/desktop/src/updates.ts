import type { DesktopOptions, DesktopUpdate, ReleaseNote } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, Notification, session, shell, type BrowserWindow, type DownloadItem } from 'electron'
import { readReceipt, writeReceipt } from './verified-release.js'
import { unlinkSync } from 'node:fs'
import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { UPDATE_NEWS } from './commands.js'
import { releaseHistory, rosetta, releases, updateFor, verifyDownload } from './release.js'

// Downloads only in a memory session that does not mix with ordinary browser downloads.
function download(url: string, path: string, progress: (n: number) => void) {
  const ses = session.fromPartition('pitter-release')
  return new Promise<void>((resolve, reject) => {
    let item: DownloadItem | undefined
    const failed = () => {
      clearTimeout(timer)
      ses.off('will-download', start)
      reject(Error('Download failed'))
    }
    const start = (_e: Electron.Event, d: DownloadItem) => {
      if (d.getURLChain()[0] !== url) {
        d.cancel()
        failed()
        return
      }
      item = d
      d.setSavePath(path)
      let last = 0
      d.on('updated', () => {
        const total = d.getTotalBytes()
        if (total <= 0) return
        const percent = Math.min(100, Math.floor((100 * d.getReceivedBytes()) / total))
        if (percent !== last) progress((last = percent))
      })
      d.once('done', (_, state) => {
        clearTimeout(timer)
        if (state === 'completed') resolve()
        else failed()
      })
    }
    const timer = setTimeout(() => {
      item?.cancel()
      failed()
    }, 600000)
    ses.once('will-download', start)
    try {
      ses.downloadURL(url)
    } catch {
      failed()
    }
  })
}

type Update = NonNullable<ReturnType<typeof updateFor>> & { notes: ReleaseNote[]; track: DesktopOptions['updateTrack'] }

/** A new version not installed yet. ready means the installer has been downloaded. */
export type UpdateNews = DesktopUpdate

export type UpdateDeps = {
  platform?: string
  arch?: string
  ko: boolean
  options: () => DesktopOptions
  /** Brings up a window to ask in. Creates one if there is none. */
  window: () => BrowserWindow | undefined
  /** The current window. Does not show it or bring it forward. */
  current: () => BrowserWindow | undefined
  /** Shows an OS notification. */
  tell: (title: string, body: string, onClick: () => void) => void
  /** A new version was found or downloaded. undefined if up to date. Shown in the app's status bar even with OS notifications off. */
  changed: (news: UpdateNews | undefined) => void
}

type UpdateDialogs = Pick<UpdateDeps, 'window' | 'current' | 'tell'> & {
  t: (ko: string, en: string) => string
  platform: string
  arch: string
  translated: boolean
  verified: ReturnType<typeof verifiedRelease>
  active: (u: Update) => boolean
  report: (u: Update, phase: UpdateNews['phase']) => void
}
function updateDialogs({
  t,
  window,
  current,
  tell,
  platform,
  arch,
  translated,
  verified,
  active,
  report,
}: UpdateDialogs) {
  const warning = translated
    ? t(
        'Intel 빌드를 Rosetta로 실행하고 있어 속도가 느릴 수 있습니다. 이번 업데이트를 설치하면 Apple Silicon 빌드로 전환됩니다.',
        'Rosetta may slow down this Intel build. Install this update to switch to the Apple Silicon build.',
      )
    : ''
  const receipt = join(app.getPath('userData'), 'pending-update.txt')
  const details = (u: Update) =>
    [
      'Pitter ' + app.getVersion() + ' → ' + u.next,
      u.name,
      warning,
      ...u.notes.map((n) => ['v' + n.version, n.name, n.published, n.body].filter(Boolean).join('\n')),
    ]
      .filter(Boolean)
      .join('\n\n')
  const failed = t(
    '업데이트를 확인하거나 설치본을 저장하고 여는 중에 오류가 발생했습니다.',
    'Could not check for updates, verify, save or open the installer.',
  )
  /**
   * Returns the number of the chosen button. On macOS, without a parent window even the async function blocks the main thread until answered,
   * stopping the server in the same process too. So always attach it to a window; if there is none or it disappears while asking, treat it as cancelled.
   */
  async function ask(o: Electron.MessageBoxOptions, w = window()): Promise<number> {
    const cancel = o.cancelId ?? 0
    if (!w) return cancel
    let closed = () => {}
    // If the window is destroyed, the dialog never answers. Just waiting would block all later checks.
    const gone = new Promise<number>((done) => (closed = () => done(cancel)))
    w.once('closed', closed)
    try {
      return await Promise.race([dialog.showMessageBox(w, o).then((r) => r.response), gone])
    } finally {
      if (!w.isDestroyed()) w.off('closed', closed)
    }
  }
  /**
   * A question long after the press, such as when a download finishes. If a window is visible, attach to it without bringing it forward;
   * if not, use a notification instead of showing a window. Clicking the notification then opens the window.
   */
  async function askLater(title: string, body: string, go: (w?: BrowserWindow) => Promise<void>) {
    const w = current()
    if (w?.isVisible() && !w.isMinimized()) await go(w)
    else tell(title, body, () => void go())
  }
  async function offerInstaller(update: Update, file: string, w?: BrowserWindow) {
    if (!active(update)) return
    const mac = platform === 'darwin'
    const guide = mac
      ? t(
          '설치를 누르면 디스크 이미지가 열립니다. Pitter를 종료하고 응용 프로그램 폴더로 옮긴 뒤 다시 실행하세요.',
          'Install opens the disk image. Quit Pitter, move it to Applications and open it again.',
        )
      : t(
          '작업을 저장하세요. 설치하면 Pitter가 다시 시작됩니다.',
          'Save your work. Pitter will restart after installation.',
        )
    const choice = await ask(
      {
        message: t('다운로드 파일을 검증했습니다.', 'Download verified'),
        detail: guide + '\n\n' + details(update),
        buttons: [t('설치', 'Install'), t('나중에', 'Later')],
        cancelId: 1,
        defaultId: 1,
      },
      w,
    )
    if (choice !== 0 || !active(update)) return
    let pending = false
    try {
      await verifyDownload(file, update.digest)
      if (!active(update)) return
      report(update, 'installing')
      writeReceipt(receipt, update.next)
      pending = true
      if (mac) {
        if (await shell.openPath(file)) throw Error('Cannot open image')
        report(update, 'verified')
      } else {
        // Relaunch the installer after Pitter exits. NSIS starts the new executable only after installation.
        app.relaunch({ execPath: file, args: ['/S', '--updated', '--force-run'] })
        app.quit()
      }
    } catch {
      if (pending) await rm(receipt, { force: true }).catch(() => {})
      report(update, 'available')
      await offerReleases(w)
    }
  }
  async function offerReleases(w?: BrowserWindow) {
    const o = {
      type: 'warning' as const,
      message: failed,
      buttons: [t('GitHub 릴리스 보기', 'View releases'), t('닫기', 'Close')],
      cancelId: 1,
    }
    if ((await ask(o, w)) === 0) await shell.openExternal(releases).catch(() => {})
  }
  async function offerRollback() {
    try {
      const current = app.getVersion()
      const names =
        platform === 'win32'
          ? ['pitter-win-x64.exe']
          : arch === 'x64' && !translated
            ? ['pitter-mac-x64.dmg']
            : ['pitter-mac-arm64.dmg', 'pitter-mac-x64.dmg']
      const previous = () => verified.previous(current, names)
      const entry = previous()
      const view = t('GitHub 릴리스 보기', 'View releases')
      const close = t('닫기', 'Close')
      const choice = await ask({
        message: entry
          ? 'Pitter ' + current + ' → ' + entry.version
          : t('이전 버전의 설치본이 없습니다.', 'No previous installer is available.'),
        detail: entry
          ? t(
              '작업을 저장하고 데이터를 백업하세요. 이전 버전은 새 데이터를 읽지 못할 수 있습니다. 파일을 검증한 뒤 설치본을 엽니다.',
              'Save your work and back up your data. Older versions may not read newer data. The installer will be verified before opening.',
            )
          : t('GitHub에서 이전 릴리스를 확인하세요.', 'Check GitHub for an earlier release.'),
        buttons: entry ? [t('이전 설치본 열기', 'Open previous installer'), view, close] : [view, close],
        defaultId: entry ? 2 : 1,
        cancelId: entry ? 2 : 1,
      })
      if (choice === (entry ? 1 : 0)) {
        await shell.openExternal(releases)
        return
      }
      if (!entry || choice !== 0) return
      await verifyDownload(entry.path, entry.digest)
      const checked = previous()
      if (checked?.path !== entry.path || checked.digest !== entry.digest) throw Error('Installer changed')
      if (await shell.openPath(entry.path)) throw Error('Could not open installer')
    } catch {
      await offerReleases()
    }
  }
  function confirm(onClick: () => void) {
    try {
      const expected = readReceipt(receipt)
      if (!expected) return
      unlinkSync(receipt)
      const actual = app.getVersion()
      tell(
        actual === expected
          ? t('업데이트가 완료되었습니다.', 'Update installed')
          : t('예정한 버전과 실행 중인 버전이 다릅니다.', 'The running version differs from the expected version.'),
        'Pitter ' + actual + ' / ' + t('예정 버전 ', 'Expected ') + expected,
        onClick,
      )
    } catch {
      /* No outstanding disk image. */
    }
  }
  return { details, failed, ask, askLater, offerInstaller, offerReleases, offerRollback, confirm }
}

/** Creates the function that checks for updates. A check the user started asks in a window; an automatic check only uses OS notifications. */
export function createUpdates({
  ko,
  options,
  window,
  current,
  tell,
  changed,
  platform = process.platform,
  arch = process.arch,
}: UpdateDeps) {
  const t = (a: string, b: string) => (ko ? a : b)
  const history = releaseHistory()
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'), app.getPath('downloads'))
  const translated = rosetta(platform, app.runningUnderARM64Translation)
  let last: UpdateNews | undefined
  function publish(news?: UpdateNews) {
    last = news
    changed(news)
  }
  const active = (u: Update) => u.track === options().updateTrack
  function report(u: Update, phase: UpdateNews['phase'], progress?: number) {
    if (!active(u)) return
    publish({
      version: u.next,
      notes: u.notes,
      ready: phase === 'verified' || phase === 'installing',
      phase,
      ...(progress === undefined ? {} : { progress }),
    })
  }
  const { details, failed, ask, askLater, offerInstaller, offerReleases, offerRollback, confirm } = updateDialogs({
    t,
    window,
    current,
    tell,
    platform,
    arch,
    translated,
    verified,
    active,
    report,
  })
  let busy = false
  /** The version already announced in this run. */
  let told = ''
  async function find(manual: boolean) {
    const { updateTrack: track } = options()
    const current = app.getVersion()
    const result = await history(current, track, manual)
    if (!result || track !== options().updateTrack) return { action: 'off' as const }
    const { release, notes } = result
    const action = releaseAction(options(), release?.published_at, manual)
    if (action === 'off') return { action }
    const target = release && updateFor(release, current, platform, arch, track, translated)
    if (!target) {
      publish()
      return { action }
    }
    const update = { ...target, notes, track }
    report(update, verified.saved(update.digest) ? 'verified' : 'available')
    const done = !manual && (action === 'auto' ? verified.matches(update.digest) : told === update.next)
    return done ? { action: 'off' as const } : { action, update }
  }
  async function receive(update: Update) {
    const { next, name, url, digest } = update
    const dir = await mkdtemp(join(app.getPath('downloads'), 'pitter-' + next + '-'))
    const file = join(dir, name)
    try {
      report(update, 'downloading', 0)
      await download(url, file, (n) => report(update, 'downloading', n))
      await verifyDownload(file, digest)
      if (!active(update)) throw Error('Track changed')
      await verified.remember(digest, file, app.getVersion())
    } catch (e) {
      report(update, 'available')
      await rm(file, { force: true }).catch(() => {})
      await rmdir(dir).catch(() => {})
      throw e
    }
    told = next
    report(update, 'verified')
    return file
  }
  /** The downloaded installer. Not used if it changed in the meantime. */
  async function kept({ digest }: Update) {
    const file = verified.saved(digest)
    if (!file) return undefined
    return verifyDownload(file, digest).then(
      () => file,
      () => undefined,
    )
  }
  const received = [
    t('새 버전을 내려받았습니다.', 'Update downloaded'),
    t(
      '눌러서 릴리스 노트를 보고 설치 여부를 선택하세요.',
      'Click to review release notes and choose whether to install.',
    ),
  ] as const
  /** A check the user started. Asks in a window. */
  async function byHand() {
    let downloading = false
    try {
      const { action, update } = await find(true)
      if (action === 'off') return
      const now = 'Pitter ' + app.getVersion()
      if (!update) {
        await ask({ message: t('최신 버전을 사용하고 있습니다.', 'You are up to date.'), detail: now })
        return
      }
      const file = await kept(update)
      if (file) {
        told = update.next
        await offerInstaller(update, file)
        return
      }
      if (!active(update)) return
      report(update, 'available')
      const choice = await ask({
        message: t('새 버전이 있습니다.', 'Update available'),
        detail: details(update),
        buttons: [t('다운로드', 'Download'), t('나중에', 'Later')],
        cancelId: 1,
      })
      told = update.next
      if (choice !== 0 || !active(update)) return
      downloading = true
      const fresh = await receive(update)
      await askLater(...received, (w) => offerInstaller(update, fresh, w))
    } catch {
      if (downloading) await askLater(failed, t('눌러서 자세히 봅니다.', 'Click for details.'), offerReleases)
      else await offerReleases()
    }
  }
  /** Automatic check. Shows only a notification so work is not interrupted, and asks in a window once it is clicked. */
  async function byTimer() {
    const { action, update } = await find(false).catch(() => ({ action: 'off' as const, update: null }))
    if (action === 'off' || !update) return
    if (action === 'notify') {
      told = update.next
      const change = 'Pitter ' + app.getVersion() + ' → ' + update.next
      tell(t('새 버전이 있습니다.', 'Update available'), change, () => void check(true))
      return
    }
    try {
      await receive(update)
      tell(...received, () => void check(true))
    } catch {
      // A later automatic check can retry without interrupting the user.
    }
  }
  async function check(manual: boolean): Promise<void> {
    if (!manual && options().automaticUpdateMode === 'off') return
    if (busy) {
      if (manual)
        await ask({
          message: t('업데이트를 확인하거나 내려받고 있습니다.', 'An update check or download is in progress.'),
        })
      return
    }
    busy = true
    const previous = last
    publish({ version: '', ready: false, notes: [], phase: 'checking' })
    try {
      await (manual ? byHand() : byTimer())
    } finally {
      if (last?.phase === 'checking') publish(previous)
      busy = false
    }
  }
  async function rollback() {
    if (busy) return
    busy = true
    try {
      await offerRollback()
    } finally {
      busy = false
    }
  }
  return Object.assign(check, {
    confirm: () => confirm(() => void check(true)),
    rollback,
    reset: () => {
      told = ''
      publish()
    },
  })
}
export const CHECK_INTERVAL = 15 * 60 * 1000

/** show brings the window to the front (creating it if needed) and get returns that window. */
export function startUpdates(ko: boolean, options: UpdateDeps['options'], show: () => void, get: UpdateDeps['window']) {
  const window = () => {
    show()
    return get()
  }
  // Unless a reference is kept, the notification disappears when memory is cleaned up. It may be clicked much later.
  const held: { note?: Notification } = {}
  const tell: UpdateDeps['tell'] = (title, body, onClick) => {
    if (!Notification.isSupported()) return
    held.note = new Notification({ title, body })
    held.note.on('click', onClick)
    held.note.show()
  }
  let news: UpdateNews | undefined
  const changed: UpdateDeps['changed'] = (next) => {
    news = next
    get()?.webContents.send(UPDATE_NEWS, next)
  }
  const check = createUpdates({ ko, options, window, current: get, tell, changed })
  setTimeout(() => void check(false), 15000).unref()
  setInterval(() => void check(false), CHECK_INTERVAL).unref()
  return Object.assign(() => void check(true), {
    news: () => news,
    reset: check.reset,
    confirm: check.confirm,
    rollback: () => void check.rollback(),
  })
}
