import { isStoreBuild } from './store-build.js'
import { updateSnooze } from './update-snooze.js'
import { offerNews } from './update-news.js'
import { lookForUpdates, updateSchedule, type Checked } from './update-schedule.js'
import type { DesktopUpdateAction, DesktopOptions, DesktopUpdate, ReleaseNote } from '@pitter/protocol'
import { releaseAction, verifiedRelease } from './desktop-options.js'
import { app, dialog, Notification, shell, type BrowserWindow } from 'electron'
import { openExternalLink } from './open-external.js'
import { readReceipt, writeReceipt } from './verified-release.js'
import { unlinkSync } from 'node:fs'
import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { unattendedUpdate, unused } from './unattended-update.js'
import { updateAtStart, type StartView } from './startup-update.js'
import { UPDATE_NEWS } from './commands.js'
import { download } from './update-download.js'
import { authenticUpdate } from './update-signature.js'
import { macInstaller, type MacInstaller } from './mac-install.js'
import { releaseHistory, rosetta, releases, updateFor, verifyDownload } from './release.js'

type Update = NonNullable<ReturnType<typeof updateFor>> & {
  notes: ReleaseNote[]
  track: DesktopOptions['updateTrack']
  mandatory?: boolean
}

/** A new version not installed yet. ready means the installer has been downloaded. */
export type UpdateNews = DesktopUpdate

export type UpdateDeps = {
  signingPublicKey?: string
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
  /** Replaces the app on macOS. Without it, the disk image opens and the user moves the app. */
  installer?: MacInstaller | undefined
  /** A new version was found or downloaded. undefined if up to date. Shown in the app's status bar even with OS notifications off. */
  changed: (news: UpdateNews | undefined) => void
  /** A check ended, together with the download it started. */
  checked?: ((result: Checked) => void) | undefined
}

type UpdateDialogs = Pick<UpdateDeps, 'window' | 'tell' | 'installer'> & {
  t: (ko: string, en: string) => string
  platform: string
  arch: string
  translated: boolean
  verified: ReturnType<typeof verifiedRelease>
  active: (u: Update) => boolean
  report: (u: Update, phase: UpdateNews['phase'], progress?: number) => void
}
function updateDialogs({
  t,
  window,
  tell,
  installer,
  platform,
  arch,
  translated,
  verified,
  active,
  report,
}: UpdateDialogs) {
  const receipt = join(app.getPath('userData'), 'pending-update.txt')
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
  async function openImage(update: Update, file: string) {
    if (await shell.openPath(file)) throw Error('Cannot open image')
    report(update, 'verified')
    // Not awaited, so that the answer does not hold up later checks.
    void ask({
      message: t('설치 화면을 열었습니다.', 'The installer is open.'),
      detail: t(
        'Pitter를 종료하고 응용 프로그램 폴더로 옮긴 뒤 다시 여세요.',
        'Quit Pitter, move it to Applications and open it again.',
      ),
    }).catch(() => {})
  }
  /** still: nobody is there to answer, so it shows nothing, and asks again after the slow part whether it may go on. */
  async function install(update: Update, file: string | undefined, still?: () => Promise<boolean>) {
    if (!active(update)) return
    const mac = platform === 'darwin'
    let pending = false
    try {
      if (!file) throw Error('Installer missing')
      await verifyDownload(file, update.digest)
      if (!active(update)) return
      report(update, 'installing')
      const replaces = mac && (await installer?.prepare(file, update.next))
      // Otherwise the copy that is ready would be installed at some later quit.
      if (!active(update)) return installer?.forget()
      if (still && ((mac && !replaces) || !(await still()))) {
        installer?.forget()
        report(update, 'verified')
        return
      }
      writeReceipt(receipt, update.next)
      pending = true
      if (replaces) {
        // The app is replaced on the quit event. If the user stays to save something, offer the update again.
        installer?.onStay(() => {
          void rm(receipt, { force: true }).catch(() => {})
          report(update, 'verified')
        })
        app.quit()
      } else if (mac) {
        await openImage(update, file)
      } else {
        // Relaunch the installer after Pitter exits. NSIS starts the new executable only after installation.
        app.relaunch({ execPath: file, args: ['/S', '--updated', '--force-run'] })
        app.quit()
      }
    } catch {
      installer?.forget()
      if (pending) await rm(receipt, { force: true }).catch(() => {})
      report(update, 'available')
      if (!still) await offerReleases()
    }
  }
  async function offerReleases(w?: BrowserWindow) {
    const o = {
      type: 'warning' as const,
      message: failed,
      buttons: [t('GitHub 릴리스 보기', 'View releases'), t('닫기', 'Close')],
      cancelId: 1,
    }
    if ((await ask(o, w)) === 0) await openExternalLink(releases)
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
        // A browser that will not take the releases page leaves the warning below as the way out.
        if (!(await openExternalLink(releases))) throw Error('Could not open the releases page')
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
    void installer?.finish(app.getVersion()).catch(() => {})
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
  return { ask, install, offerReleases, offerRollback, confirm }
}

async function saveInstaller(
  update: Update,
  { active, verified, report }: Pick<UpdateDialogs, 'active' | 'verified' | 'report'>,
) {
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
}

function updateNotifications({
  t,
  current,
  tell,
  window,
}: Pick<UpdateDialogs, 't' | 'tell' | 'window'> & Pick<UpdateDeps, 'current'>) {
  const received = [
    t('새 버전을 내려받았습니다.', 'Update downloaded'),
    t(
      '눌러서 릴리스 노트를 보고 설치 여부를 선택하세요.',
      'Click to review release notes and choose whether to install.',
    ),
  ] as const
  function announce(title: string, body: string) {
    const w = current()
    if (!w?.isVisible() || w.isMinimized()) tell(title, body, () => window())
  }
  return { announce, received }
}

async function matchesFile(file: string, digest: string) {
  try {
    await verifyDownload(file, digest)
    return true
  } catch {
    return false
  }
}

export function createUpdates({
  signingPublicKey,
  ko,
  options,
  window,
  current,
  tell,
  changed,
  checked,
  installer,
  platform = process.platform,
  arch = process.arch,
}: UpdateDeps) {
  const t = (a: string, b: string) => (ko ? a : b)
  const history = releaseHistory()
  const verified = verifiedRelease(join(app.getPath('userData'), 'verified-release.txt'), app.getPath('downloads'))
  const translated = rosetta(platform, app.runningUnderARM64Translation)
  const snooze = updateSnooze(join(app.getPath('userData'), 'update-snooze.json'))
  let candidate: Update | undefined
  let manualOffer = false
  let last: UpdateNews | undefined
  function publish(news?: UpdateNews) {
    last = news
    changed(news)
  }
  const active = (u: Update) => candidate === u && u.track === options().updateTrack
  function report(u: Update, phase: UpdateNews['phase'], progress?: number) {
    if (!active(u)) return
    const muted = !manualOffer && options().automaticUpdateMode === 'off'
    publish({ ...offerNews(u, phase, progress), ...snooze.status(u.next, u.mandatory), muted, rosetta: translated })
  }
  const { ask, install, offerReleases, offerRollback, confirm } = updateDialogs({
    t,
    window,
    tell,
    installer,
    platform,
    arch,
    translated,
    verified,
    active,
    report,
  })
  let busy = false
  let outcome: Checked | undefined
  /** The version already announced in this run. */
  let told = ''
  async function find(manual: boolean) {
    const { updateTrack: track } = options()
    const current = app.getVersion()
    const result = await history(current, track, manual)
    if (!result || track !== options().updateTrack) return { action: 'off' as const }
    const { release, notes } = result
    const action = releaseAction(options(), release?.published_at, manual)
    outcome = { ok: true }
    if (action === 'off') return { action }
    if (release && !authenticUpdate(release, signingPublicKey)) {
      candidate = undefined
      publish()
      throw Error('Invalid update signature')
    }
    const target = release && updateFor(release, current, platform, arch, track, translated)
    outcome = { ok: true, pending: target?.next }
    if (!target) {
      candidate = undefined
      publish()
      return { action }
    }
    const update = { ...target, notes, track }
    candidate = update
    manualOffer = manual
    if (manual) snooze.clear()
    const file = verified.saved(update.digest)
    const ready = file && (!manual || (await matchesFile(file, update.digest)))
    if (!active(update)) return { action: 'off' as const }
    report(update, ready ? 'verified' : 'available')
    if (last?.snoozedUntil) return { action: 'off' as const }
    const done = !manual && (action === 'auto' ? verified.matches(update.digest) : told === update.next)
    return done ? { action: 'off' as const } : { action, update }
  }
  async function receive(update: Update) {
    await saveInstaller(update, { active, verified, report })
    if (!active(update)) return
    told = update.next
    report(update, 'verified')
  }
  const { announce, received } = updateNotifications({ t, current, tell, window })
  async function byHand() {
    try {
      const { action, update } = await find(true)
      if (action === 'off') return
      const now = 'Pitter ' + app.getVersion()
      if (!update) {
        await ask({ message: t('최신 버전을 사용하고 있습니다.', 'You are up to date.'), detail: now })
        return
      }
      told = update.next
      window()
    } catch {
      outcome = { ok: false }
      await offerReleases()
    }
  }
  async function byTimer() {
    try {
      const { action, update } = await find(false)
      if (action === 'off' || !update) return
      if (action === 'notify') {
        told = update.next
        const change = 'Pitter ' + app.getVersion() + ' → ' + update.next
        announce(t('새 버전이 있습니다.', 'Update available'), change)
        return
      }
      await receive(update)
      if (active(update)) announce(...received)
    } catch {
      // A later automatic check can retry without interrupting the user.
      outcome = { ok: false }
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
    outcome = undefined
    const previous = last
    if (!last) publish({ version: '', ready: false, notes: [], phase: 'checking' })
    try {
      await (manual ? byHand() : byTimer())
    } finally {
      if (last?.phase === 'checking') publish(previous)
      if (outcome) checked?.(outcome)
      busy = false
    }
  }
  async function rollback() {
    if (busy) return
    busy = true
    try {
      snooze.clear()
      if (candidate && last) report(candidate, last.phase)
      await offerRollback()
    } finally {
      busy = false
    }
  }
  async function act(action: DesktopUpdateAction, version: string, still?: () => Promise<boolean>) {
    const update = candidate
    if (!update || !active(update) || update.next !== version || !last) return false
    if (action === 'openRelease') return openExternalLink(releases)
    if (last.snoozedUntil && Date.parse(last.snoozedUntil) > Date.now()) return false
    if (busy || !['available', 'verified'].includes(last.phase)) return false
    if (action === 'later' && !last.mandatory) {
      snooze.later(version)
      report(update, last.phase)
      return true
    }
    busy = true
    try {
      if (action === 'download' && last.phase === 'available') {
        await receive(update)
        if (active(update)) announce(...received)
      } else if (action === 'install' && last.phase === 'verified') {
        await install(update, verified.saved(update.digest), still)
      } else return false
      return true
    } catch {
      await offerReleases()
      return false
    } finally {
      busy = false
    }
  }
  return Object.assign(check, {
    act,
    refresh: () => {
      if (candidate && last) {
        manualOffer = false
        report(candidate, last.phase, last.progress)
      }
    },
    confirm: () => confirm(() => void check(true)),
    rollback,
    reset: () => {
      told = ''
      candidate = undefined
      installer?.forget()
      snooze.clear()
      publish()
    },
  })
}

/** show brings the window to the front (creating it if needed) and get returns that window. */
export function startUpdates(
  ko: boolean,
  options: UpdateDeps['options'],
  show: () => void,
  get: UpdateDeps['window'],
  origin?: () => string,
  /** Quitting now would interrupt work on this computer. */
  busy: () => Promise<boolean> = async () => false,
) {
  // Desktop Bridge owns updates. Do not create a release client, timers, news or installer callbacks.
  if (isStoreBuild()) return undefined
  const window = () => {
    show()
    return get()
  }
  // Unless a reference is kept, the notification disappears when memory is cleaned up. It may be clicked much later.
  const held: { note?: Notification } = {}
  const tell: UpdateDeps['tell'] = (title, body, onClick) => {
    // The start window already says it.
    if (watcher || !Notification.isSupported()) return
    held.note = new Notification({ title, body })
    held.note.on('click', onClick)
    held.note.show()
  }
  let news: UpdateNews | undefined
  let watcher: ((news: UpdateNews | undefined) => void) | undefined
  const changed: UpdateDeps['changed'] = (next) => {
    news = next
    watcher?.(next)
    const contents = get()?.webContents
    if (contents && (!origin || URL.parse(contents.getURL())?.origin === origin())) contents.send(UPDATE_NEWS, next)
  }
  const installer =
    process.platform === 'darwin'
      ? macInstaller({ file: join(app.getPath('userData'), 'update-install.json') })
      : undefined
  // First of the quit listeners, because a later one may end the process at once.
  if (installer) app.prependListener('quit', installer.swap)
  const schedule = updateSchedule(join(app.getPath('userData'), 'update-check.json'))
  const checked = (result: Checked) => schedule.note(result, options().updateTrack)
  const check = createUpdates({ ko, options, window, current: get, tell, changed, checked, installer })
  const look = lookForUpdates({ schedule, options, news: () => news, check, version: () => app.getVersion() })
  const unattended = unattendedUpdate({
    options,
    news: () => news,
    free: () => unused(get, busy),
    install: (version, still) => check.act('install', version, still),
  })
  setInterval(() => void unattended(), 60_000).unref()
  return Object.assign(() => void check(true), {
    /** Call before opening the window. Installs a new version first if the user chose that. */
    atStart: (view: StartView, held: () => Promise<boolean>) =>
      updateAtStart({
        options,
        view,
        held,
        check: look,
        install: unattended,
        watch: (tell) => (watcher = tell),
      }),
    news: () => news,
    act: (action: DesktopUpdateAction, version: string) => check.act(action, version),
    refresh: check.refresh,
    reset: check.reset,
    confirm: check.confirm,
    rollback: () => void check.rollback(),
    stay: () => installer?.stay(),
  })
}
