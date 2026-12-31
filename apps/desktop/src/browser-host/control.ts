import { dialog, shell } from 'electron'
import { belongs, copySite } from '../browser-login.js'
import { mergeStorage } from '../login-store.js'
import { ME, CLOSE_READ_MS, type DesktopBrowserHost, type HostState, type HostRuntime } from './contracts.js'

export function createControl(
  state: HostState,
  runtime: HostRuntime,
): Pick<
  DesktopBrowserHost,
  | 'canSleepAgent'
  | 'memoryCritical'
  | 'throttleAgent'
  | 'download'
  | 'reload'
  | 'close'
  | 'control'
  | 'lend'
  | 'resize'
  | 'message'
  | 'copyLogin'
  | 'resetLogin'
  | 'flush'
  | 'busy'
  | 'listed'
> {
  return {
    canSleepAgent: runtime.canSleepAgent,
    memoryCritical: runtime.memoryCritical,
    throttleAgent: (id, idle) => {
      const p = runtime.pages.get(id)
      if (!p || p.owner !== 'agent' || (idle && (runtime.taken.has(p.spaceId) || runtime.seen(p)))) return
      const wc = runtime.live(id)
      if (wc && wc.getBackgroundThrottling() !== idle) wc.setBackgroundThrottling(idle)
    },
    download: (id, a) => {
      const d = runtime.downloads.get(id)
      if (!d) return
      if (a === 'cancel') return d.item.cancel()
      if (d.view.state === 'done') shell.showItemInFolder(d.path)
    },
    reload: (pageId) => runtime.live(pageId)?.reload(),
    close: (pageId) => {
      runtime.naps.delete(pageId)
      for (const w of runtime.held.values()) w.delete(pageId)
      const p = runtime.pages.get(pageId)
      if (!p) return
      runtime.forget(p)
      const wc = p.view.webContents
      const shut = () => {
        if (wc && !wc.isDestroyed()) wc.close()
      }
      if (p.owner !== 'user') return shut()
      // Record localStorage before closing. Do not wait for a frozen page.
      void runtime.note(p, CLOSE_READ_MS).finally(() => {
        runtime.touch(p)
        shut()
      })
    },
    control: (spaceId, who) => {
      if (who === 'user') runtime.taken.add(spaceId)
      else runtime.taken.delete(spaceId)
      runtime.sizes.delete(spaceId)
      for (const p of runtime.pages.values()) {
        if (p.spaceId !== spaceId || p.view.webContents.isDestroyed()) continue
        p.view.webContents.setBackgroundThrottling(false)
        runtime.sizes.delete(p.id)
        if (who !== 'user') {
          runtime.settle(p, { ok: false })
          runtime.detach(p)
        }
        if (!p.placed) runtime.fit(p)
        // A navigation the server has not answered yet holds up CDP commands too. Stop it and return to the blank page.
        if (who === 'agent' && p.blank) {
          delete p.blank
          p.view.webContents.stop()
        }
        p.view.webContents.setAudioMuted(who !== 'user')
      }
    },
    lend: (pageId, on) => {
      const p = runtime.pages.get(pageId)
      const wc = runtime.live(pageId)
      if (!p || !wc || p.owner !== 'user' || on === runtime.lent.has(pageId)) return
      wc.setBackgroundThrottling(!on)
      if (on) {
        void runtime.docks.close(pageId, wc)
        delete p.full
        // Keeps sound of a page viewed on the phone from playing on this computer.
        runtime.lent.set(pageId, wc.isAudioMuted())
        wc.setAudioMuted(true)
        if (p.placed) runtime.detach(p)
        else runtime.toStage(p)
      } else {
        wc.setAudioMuted(runtime.lent.get(pageId) === true)
        runtime.offStage(p)
        runtime.lent.delete(pageId)
        runtime.sizes.delete(pageId)
        p.view.setBorderRadius(8)
      }
      runtime.emulate(p)
    },
    resize: (id, size) => {
      if (size) runtime.sizes.set(id, size)
      else runtime.sizes.delete(id)
      for (const p of runtime.pages.values())
        if (
          (p.id === id || (p.owner === 'agent' && p.spaceId === id)) &&
          runtime.staged(p) &&
          !p.placed &&
          !p.view.webContents.isDestroyed()
        )
          runtime.fit(p)
    },
    message: async (pageId, d) => {
      const w = state.opts.window()
      const p = runtime.pages.get(pageId)
      if (!w || !p) return false
      const isKo = state.opts.ko()
      const leave = d.type === 'beforeunload'
      const choice = d.type === 'confirm' || leave
      const { response } = await dialog.showMessageBox(w, {
        type: choice ? 'question' : 'info',
        message: leave
          ? isKo
            ? '이 페이지를 나갈까요? 저장하지 않은 내용이 사라질 수 있어요.'
            : 'Leave this page? Unsaved changes may be lost.'
          : d.message,
        detail: URL.parse(p.view.webContents.getURL())?.host ?? '',
        buttons: leave
          ? isKo
            ? ['나가기', '머무르기']
            : ['Leave', 'Stay']
          : choice
            ? isKo
              ? ['확인', '취소']
              : ['OK', 'Cancel']
            : [isKo ? '확인' : 'OK'],
        defaultId: 0,
        cancelId: choice ? 1 : 0,
      })
      // Dialogs that take text (prompt) are not supported, as in Electron.
      return d.type !== 'prompt' && response === 0
    },
    copyLogin: async (from, to, site) => {
      const open = (id: string) => runtime.sessionOf(id, id === ME ? 'user' : 'agent')
      const login = runtime.loginOf(ME)
      // Nothing is saved before restoring, so open it first when moving to my browser too.
      await login.ready()
      if (from === 'me' && login.locked)
        throw new Error(
          'Saved logins are still opening. Check for a prompt on the server computer, then approve again.',
        )
      const { count, storage: copied } = await copySite(open(from), open(to), site, [...runtime.visited(from)])
      if (to === 'me') {
        // Make origins that my tabs have not opened yet get saved too.
        for (const o of runtime.visited(from))
          if (belongs(URL.parse(o)?.hostname ?? '', site)) runtime.visited('me').add(o)
        login.storage = mergeStorage(login.storage, copied)
        login.touch()
      }
      return count
    },
    resetLogin: () => runtime.logins.forEach((l) => l.reset()),
    flush: async () =>
      void (await Promise.all([runtime.ext.close(), ...[...runtime.logins.values()].map((l) => l.flush())])),
    busy: () =>
      [...runtime.downloads.values()].some((d) => d.view.state === 'active') ||
      [...runtime.pages.values()].some((p) => runtime.unfinished(p)),
    listed: runtime.ext.listed,
  }
}
