import type { Pane, PaneSink, PaneFit, PaneSession } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { type ServerMessage, type HostSummary } from '@pitter/protocol'
import { isSshTerminal } from '../terminal-id.js'
import { newId, REATTACH_DELAYS } from './helpers.js'
import type { StoreContext } from './context.js'

export function terminalActions(ctx: StoreContext) {
  type Target = Pick<Pane, 'hostId' | 'terminalId'>
  const dismiss = (pane: Target) => {
    const { ssh } = ctx.state
    if (ssh.startup?.[pane.terminalId]?.hostId !== pane.hostId) return
    const { [pane.terminalId]: removed, ...startup } = ssh.startup
    ctx.set({ ssh: { ...ssh, startup } })
    return removed
  }
  return {
    finishSshStartup: (pane: Target, command?: string) => {
      const offer = dismiss(pane)
      if (!offer?.ready || offer.command !== command || ctx.state.disconnected) return
      const { ssh } = ctx.state
      const terminal = ssh.terminals.find((t) => t.terminalId === pane.terminalId && t.hostId === pane.hostId)
      if (!terminal || !ssh.connections.some((c) => c.id === terminal.connectionId && c.startupCommand === command))
        return
      ctx.sessions.get(paneKey(pane))?.input(command + '\r')
    },
    setTerminalPreference: ({ hostId, terminalId }: Pane, setting: 'keep' | 'detectTitle', enabled: boolean) =>
      ctx.client.send({ v: 1, type: 'terminal.preference', hostId, terminalId, setting, enabled }),
    setTerminalParent: ({ hostId, terminalId }: Pane, parentId: string | null) =>
      ctx.client.send({ v: 1, type: 'terminal.parent', hostId, terminalId, parentId }),
    connectPane: (
      pane: Pick<Pane, 'hostId' | 'terminalId'>,
      size: { cols: number; rows: number },
      sink: PaneSink,
      /** unsized: the pane has no place on the page yet, so size only fills the message and must not reach the shell. */
      opts: { phone?: boolean; observer?: boolean; unsized?: boolean } = {},
    ): PaneSession => {
      const key = paneKey(pane)
      const ref = { hostId: pane.hostId, terminalId: pane.terminalId }
      const remote = isSshTerminal(pane.terminalId)
      // 끝난 셸에는 다시 붙을 수 없다. 마지막 화면을 남기고 사용자가 새로 연다.
      let resumed = false
      /** No real size is known yet. */
      let unsized = opts.unsized === true
      /** The server has not been told a real size. Until then an attach may not resume quietly with one. */
      let due = unsized
      let over = false
      let cols = size.cols
      let rows = size.rows
      const terminalState = (hosts: HostSummary[]) => {
        const h = hosts.find((h) => h.id === pane.hostId)
        return h?.daemon?.state === 'connected' ? 'connected' : h?.state
      }
      let hostState = terminalState(ctx.state.hosts)
      let disposed = false
      // 기기는 붙어 있는데 구독만 닫혔을 때 다시 붙는 간격(ms). 스냅샷을 받으면 처음으로 돌아간다.
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let attaching: string | undefined
      const retryAttach = () => {
        clearTimeout(retryTimer)
        if (!disposed && !ctx.state.disconnected && (hostState === undefined || hostState === 'connected'))
          retryTimer = setTimeout(attach, REATTACH_DELAYS[Math.min(retry++, REATTACH_DELAYS.length - 1)])
      }
      const attach = () => {
        if (disposed || over || ctx.state.disconnected || (hostState && hostState !== 'connected')) return
        attaching = newId('req')
        clearTimeout(retryTimer)
        retryTimer = undefined
        const quiet = unsized || (resumed && !due)
        if (!unsized) due = false
        ctx.client.send({
          v: 1,
          type: 'terminal.attach',
          reqId: attaching,
          ...(quiet ? { resumed: true } : {}),
          ...(opts.observer ? { observer: true } : {}),
          ...ref,
          cols,
          rows,
          ...(opts.phone ? { phone: true as const } : {}),
        })
      }
      // 서버 WebSocket이 다시 열리면 새 서버 세션에는 붙은 터미널이 없다.
      const offReconnect = ctx.client.onReconnect(() => {
        if (remote) dismiss(ref)
        if (!remote) sink.reset()
        attach()
      })
      // A banner can precede the prompt. Leave the final decision to the person at the terminal.
      const offerStartup = (text: string) => {
        if (!remote || opts.observer || over || disposed || !resumed) return
        const { ssh } = ctx.state
        const offer = ssh.startup?.[ref.terminalId]
        if (offer && !offer.ready && offer.hostId === ref.hostId && text.trim()) {
          ctx.set({ ssh: { ...ssh, startup: { ...ssh.startup, [ref.terminalId]: { ...offer, ready: true } } } })
        }
      }
      const output = (m: ServerMessage) => {
        if (!('terminalId' in m) || m.hostId !== pane.hostId || m.terminalId !== pane.terminalId) return
        if (m.type === 'terminal.size') return sink.size?.(m.cols, m.rows)
        if (m.type === 'terminal.data') {
          offerStartup(m.data)
          return sink.write(m.data)
        }
        if (m.type === 'terminal.fit') {
          // 폰 크기가 풀리면 orca는 폰이 붙기 전 크기로 돌아간다. 데스크톱 칸은 제 크기를 다시 알린다.
          if (m.mode === 'desktop' && !opts.phone && !opts.observer && !disposed && !unsized)
            ctx.client.send({ v: 1, type: 'terminal.resize', ...ref, cols, rows })
        } else if (m.type === 'terminal.snapshot') {
          attaching = undefined
          clearTimeout(retryTimer)
          resumed = true
          retry = 0
          if (m.cwd) ctx.actions().setCwd(ref, m.cwd)
          sink.snapshot?.({
            ...(m.cwd ? { cwd: m.cwd } : {}),
            answered: m.answered === true,
            cols: m.cols,
            rows: m.rows,
          })
          if (m.gap && !ctx.state.gaps[key]) ctx.set({ gaps: { ...ctx.state.gaps, [key]: 'shown' } })
          sink.reset()
          sink.write(m.serialized)
          offerStartup(m.serialized)
        }
      }
      const off = ctx.actions().onTerminalMessage((m) => {
        if (m.type === 'error' && attaching && m.reqId === attaching) {
          attaching = undefined
          if (remote) {
            dismiss(ref)
            over = true
            return sink.ended('ssh_lost')
          }
          sink.ended('error')
          retryAttach()
          return
        }
        if (m.type === 'hosts.changed') {
          const now = terminalState(m.hosts)
          const back = now === 'connected' && hostState !== 'connected' && !attaching
          if (now !== 'connected') attaching = undefined
          hostState = now
          if (back) {
            sink.reset()
            attach()
          }
          return
        }
        if (m.type !== 'terminal.ended') return output(m)
        if (m.hostId !== pane.hostId || m.terminalId !== pane.terminalId) return
        if (remote) dismiss(ref)
        if (m.reason === 'slow-client') attach()
        else {
          over = remote
          sink.ended(remote && m.reason !== 'end' ? 'ssh_lost' : m.reason)
          // 'end'는 터미널이 끝난 것이다. 그 밖(소켓 닫힘·오류)은 기다렸다가 다시 붙는다.
          clearTimeout(retryTimer)
          attaching = undefined
          if (m.reason !== 'end' && !remote) retryAttach()
        }
      })
      const session: PaneSession = {
        focus: () => {
          if (!disposed && !ctx.state.disconnected && !opts.observer)
            ctx.client.send({ v: 1, type: 'terminal.focus', ...ref })
        },
        input: (data, automatic) => {
          if (opts.observer || disposed || ctx.state.disconnected || (hostState && hostState !== 'connected')) return
          if (remote && !automatic) dismiss(ref)
          ctx.client.send({
            v: 1,
            type: 'terminal.input',
            ...ref,
            data,
            ...(automatic ? { automatic: true as const } : {}),
          })
        },
        resize: (c, r) => {
          if (opts.observer || (!unsized && c === cols && r === rows)) return
          unsized = false
          if (!ctx.state.disconnected) due = false
          cols = c
          rows = r
          ctx.client.send({ v: 1, type: 'terminal.resize', ...ref, cols, rows })
        },
        dispose: () => {
          if (disposed) return
          if (remote && !opts.observer && resumed) dismiss(ref)
          disposed = true
          clearTimeout(retryTimer)
          off()
          offReconnect()
          if (ctx.sessions.get(key) === session) ctx.sessions.delete(key)
          ctx.client.send({ v: 1, type: 'terminal.detach', ...ref })
        },
      }
      ctx.sessions.get(key)?.dispose()
      ctx.sessions.set(key, session)
      attach()
      return session
    },
    /** 폰 크기로 맞춘 터미널 상태(없으면 데스크톱 크기). */
    fitOf: (hostId: string, terminalId: string): PaneFit | undefined => ctx.state.fits[paneKey({ hostId, terminalId })],
    /** 폰 크기로 맞춘 터미널을 지금 데스크톱 크기로 되돌린다. */
    restoreTerminal: (ref: Pick<Pane, 'hostId' | 'terminalId'>) =>
      ctx.client.send({ v: 1, type: 'terminal.restore', hostId: ref.hostId, terminalId: ref.terminalId }),
    /** 출력이 빠졌다는 알림을 이 탭에서 닫는다. */
    dismissGap: (ref: Pick<Pane, 'hostId' | 'terminalId'>) =>
      ctx.set({ gaps: { ...ctx.state.gaps, [paneKey(ref)]: 'dismissed' } }),
    /** 여러 탭을 닫는다. 고정했거나 저장하지 않은 글이 있는 탭은 남긴다. */
  }
}
