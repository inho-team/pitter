import { errorMessage } from '../api/api-failure.js'
import type { CloudflareStatus, DeviceSummary, PairCode, RemoteSettingsPatch, RemoteStatus } from '@pitter/protocol'
import QRCode from 'qrcode'
import { useEffect, useState, useRef, useCallback, useId } from 'react'
import { isDeclined } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export type RemotePanelProps = {
  client: Pick<PitterClient, 'remote' | 'adminLock'> & Partial<Pick<PitterClient, 'onMessage' | 'onReconnect'>>
  /** 맥 창. PIN을 정하는 칸은 여기에만 있다. */
  local: boolean
  computersFirst?: boolean
  settingsPage?: boolean
  cloudflarePollMs?: number
}

/** 화면에 보일 오류. 사용자가 취소한 것은 보이지 않는다. */
export const msg = (e: unknown) => (isDeclined(e) ? undefined : errorMessage(e))

function useNow(expiresAt?: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expiresAt) return
    const tick = () => {
      const time = Date.now()
      setNow(time)
      if (time >= expiresAt) clearInterval(id)
    }
    const id = setInterval(tick, 1000)
    tick()
    return () => clearInterval(id)
  }, [expiresAt])
  return now
}

function useDeviceList(remote: PitterClient['remote'], enabled: boolean, setError: (value?: string) => void) {
  const [devices, setDevices] = useState<DeviceSummary[]>([])
  const revisionRef = useRef(0)
  const pending = useRef(0)

  const load = useCallback(
    (live: () => boolean, initial = false) => {
      if (!initial && (document.hidden || pending.current === revisionRef.current)) return
      const request = ++revisionRef.current
      pending.current = request
      void remote
        .devices()
        .then(
          (list) => {
            if (live() && request === revisionRef.current) setDevices(list)
          },
          (e) => {
            if (initial && live() && request === revisionRef.current) setError(msg(e))
          },
        )
        .finally(() => {
          if (pending.current === request) pending.current = 0
        })
    },
    [remote, setError],
  )

  useEffect(() => {
    let live = true
    load(() => live, true)
    return () => {
      live = false
    }
  }, [load])

  useEffect(() => {
    if (!enabled) return
    let live = true
    const resume = () => load(() => live)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      live = false
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [enabled, load])

  return { devices, setDevices, revisionRef }
}

function usePairingPoll(
  remote: PitterClient['remote'],
  watching: boolean,
  refreshing: boolean,
  revisionRef: { current: number },
  receive: (list: DeviceSummary[], poll: boolean) => void,
) {
  useEffect(() => {
    if (!watching || refreshing) return
    let live = true
    let pending = false
    const timer = setInterval(() => {
      if (document.hidden || pending) return
      pending = true
      const request = revisionRef.current
      void remote
        .devices()
        .then(
          (list) => {
            if (!live || request !== revisionRef.current) return
            receive(list, true)
          },
          () => {},
        )
        .finally(() => {
          pending = false
        })
    }, 3000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [watching, refreshing, remote, receive, revisionRef])
}

export function useRemotePanel({ client, local, cloudflarePollMs, settingsPage }: RemotePanelProps) {
  const setupHint = useId()
  const { remote } = client
  const { t, lang } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  const [cf, setCf] = useState<CloudflareStatus>()
  const [code, setCode] = useState<PairCode & { qr?: string; shownAt: number }>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [route, setRoute] = useState<'tailscale' | 'cloudflare'>()
  const [copy, feedback] = useState<'remote.copied' | 'remote.copyFailed'>()
  const [paired, setPaired] = useState(false)
  const [creating, create] = useState(false)
  const [refreshing, refresh] = useState(false)
  const { devices, setDevices, revisionRef } = useDeviceList(
    remote,
    local && ![code, creating, busy, refreshing].some(Boolean),
    setError,
  )
  const now = useNow(code?.expiresAt)
  const issuance = useRef(0)
  const receive = useCallback(
    (list: DeviceSummary[], poll = false) => {
      const added = list.some((d) => !devices.some((old) => old.id === d.id))
      if (code && added) {
        setPaired(true)
        setCode(undefined)
      }
      if (!poll || added) setDevices(list)
    },
    [devices, code, setDevices],
  )

  useEffect(() => {
    let live = true
    // 하나가 실패해도 나머지 칸은 보이게 따로 받는다.
    const failed = (e: unknown) => live && setError(msg(e))
    remote.status().then((s) => live && setStatus(s), failed)
    remote
      .cloudflare()
      .then((c) => live && setCf(c))
      .catch((e: unknown) => live && setError(msg(e)))
    return () => {
      live = false
    }
  }, [remote])

  const resetPairing = useCallback(() => {
    issuance.current++
    setCode(undefined)
    feedback(undefined)
    setRoute(undefined)
    setPaired(false)
  }, [])
  const updateCloudflare = useCallback(
    (next: CloudflareStatus) => {
      if (next.url !== cf?.url || next.enabled !== cf?.enabled) resetPairing()
      setCf(next)
    },
    [cf?.url, cf?.enabled, resetPairing],
  )
  const patch = (p: RemoteSettingsPatch) => {
    setBusy(true)
    setError(undefined)
    remote
      .patch(p)
      .then((next) => {
        if (next.url !== status?.url || next.enabled !== status?.enabled) resetPairing()
        setStatus(next)
      })
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => setBusy(false))
  }
  const selected =
    route === 'tailscale' && status?.enabled && status.url
      ? route
      : route === 'cloudflare' && cf?.enabled && cf.url
        ? route
        : undefined
  const addPhone = () => {
    feedback(undefined)
    setPaired(false)
    const ticket = ++issuance.current
    setCode(undefined)
    create(true)
    setError(undefined)
    remote
      .code(selected)
      .then(async (c) => {
        const target = c.url ?? c.code
        const svg = await QRCode.toString(target, { type: 'svg', margin: 1, width: 168 })
        if (issuance.current !== ticket) return
        setCode({ ...c, qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, shownAt: Date.now() })
      })
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => create(false))
  }
  const changeDevice = async (d: DeviceSummary, remove: boolean) => {
    if (busy || (remove && !window.confirm(t('remote.confirmRemove', { name: d.name })))) return
    if (!remove && (!local || !remote.restrict)) return
    setBusy(true)
    revisionRef.current++
    refresh(false)
    setError(undefined)
    try {
      if (remove) await remote.revoke(d.id)
      else await remote.restrict!(d.id, !d.restricted)
      setDevices((list) =>
        remove
          ? list.filter((x) => x.id !== d.id)
          : list.map((x) => (x.id === d.id ? { ...x, restricted: !d.restricted } : x)),
      )
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }
  const refreshDevices = useCallback(() => {
    const request = ++revisionRef.current
    refresh(true)
    setError(undefined)
    void remote
      .devices()
      .then(
        (list) => {
          if (request === revisionRef.current) receive(list)
        },
        (e) => {
          if (request === revisionRef.current) setError(msg(e))
        },
      )
      .finally(() => {
        if (request === revisionRef.current) refresh(false)
      })
  }, [remote, receive, revisionRef])
  // 폰은 Tailscale이나 Cloudflare 중 하나가 켜져 있으면 더할 수 있다.
  const canAdd = !!status?.enabled || !!cf?.enabled
  const left = code ? Math.max(0, Math.floor((code.expiresAt - Math.max(now, code.shownAt)) / 1000)) : 0
  const watching = local && !!code && left > 0
  usePairingPoll(remote, watching, refreshing, revisionRef, receive)
  async function copyPairing(value: PairCode) {
    if (value.expiresAt <= Date.now()) return
    try {
      await navigator.clipboard.writeText(value.code)
      feedback('remote.copied')
    } catch {
      feedback('remote.copyFailed')
    }
  }
  useEffect(() => {
    const off = client.onMessage?.((message) => {
      if (message.type !== 'devices.changed') return
      if (!local) return refreshDevices()
      revisionRef.current++
      refresh(false)
      receive(message.devices)
    })
    const reconnect = client.onReconnect?.(refreshDevices)
    return () => {
      off?.()
      reconnect?.()
    }
  }, [client, local, receive, refreshDevices, revisionRef])

  const label = { fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' } as const
  const row = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 36 } as const

  return {
    client,
    local,
    cloudflarePollMs,
    settingsPage,
    setupHint,
    remote,
    t,
    lang,
    status,
    cf,
    devices,
    code,
    setCode,
    error,
    setError,
    busy,
    setRoute,
    copy,
    paired,
    creating,
    refreshing,
    updateCloudflare,
    patch,
    selected,
    addPhone,
    restrict: (d: DeviceSummary) => changeDevice(d, false),
    revoke: (d: DeviceSummary) => changeDevice(d, true),
    refreshDevices,
    canAdd,
    left,
    copyPairing,
    label,
    row,
  }
}

export type RemotePanelModel = ReturnType<typeof useRemotePanel>
