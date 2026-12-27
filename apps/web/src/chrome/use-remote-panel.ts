import type { CloudflareStatus, DeviceSummary, PairCode, RemoteSettingsPatch, RemoteStatus } from '@pitter/protocol'
import QRCode from 'qrcode'
import { useEffect, useState, useRef, useCallback, useId } from 'react'
import { isDeclined } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export type RemotePanelProps = {
  client: Pick<PitterClient, 'remote' | 'adminLock'>
  /** 맥 창. PIN을 정하는 칸은 여기에만 있다. */
  local: boolean
  settingsPage?: boolean
  cloudflarePollMs?: number
}

/** 화면에 보일 오류. 사용자가 취소한 것은 보이지 않는다. */
export const msg = (e: unknown) =>
  isDeclined(e) ? undefined : e instanceof ApiFailure ? e.error.message : (e as Error).message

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
export function useRemotePanel({ client, local, cloudflarePollMs, settingsPage }: RemotePanelProps) {
  const setupHint = useId()
  const { remote } = client
  const { t, lang } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  const [cf, setCf] = useState<CloudflareStatus>()
  const [devices, setDevices] = useState<DeviceSummary[]>([])
  const [code, setCode] = useState<PairCode & { qr?: string; shownAt: number }>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [route, setRoute] = useState<'tailscale' | 'cloudflare'>()
  const [copy, feedback] = useState<'remote.copied' | 'remote.copyFailed'>()
  const [paired, setPaired] = useState(false)
  const [creating, create] = useState(false)
  const [refreshing, refresh] = useState(false)
  const revision = useRef(0)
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
    [devices, code],
  )

  useEffect(() => {
    let live = true
    // 하나가 실패해도 나머지 칸은 보이게 따로 받는다.
    const failed = (e: unknown) => live && setError(msg(e))
    remote.status().then((s) => live && setStatus(s), failed)
    const request = ++revision.current
    remote.devices().then((list) => {
      if (live && request === revision.current) setDevices(list)
    }, failed)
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
  const revoke = (d: DeviceSummary) => {
    if (busy || !window.confirm(t('remote.confirmRemove', { name: d.name }))) return
    setBusy(true)
    revision.current++
    refresh(false)
    return remote
      .revoke(d.id)
      .then(() => setDevices((list) => list.filter((x) => x.id !== d.id)))
      .catch((e: unknown) => setError(msg(e)))
      .finally(() => setBusy(false))
  }
  function refreshDevices() {
    const request = ++revision.current
    refresh(true)
    setError(undefined)
    void remote
      .devices()
      .then(
        (list) => {
          if (request === revision.current) receive(list)
        },
        (e) => {
          if (request === revision.current) setError(msg(e))
        },
      )
      .finally(() => {
        if (request === revision.current) refresh(false)
      })
  }
  // 폰은 Tailscale이나 Cloudflare 중 하나가 켜져 있으면 더할 수 있다.
  const canAdd = !!status?.enabled || !!cf?.enabled
  const left = code ? Math.max(0, Math.floor((code.expiresAt - Math.max(now, code.shownAt)) / 1000)) : 0
  const watching = local && !!code && left > 0
  useEffect(() => {
    if (!watching || refreshing) return
    let live = true
    const request = revision.current
    let pending = false
    const timer = setInterval(() => {
      if (document.hidden || pending) return
      pending = true
      void remote
        .devices()
        .then(
          (list) => {
            if (!live || request !== revision.current) return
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
  }, [watching, refreshing, remote, receive])
  async function copyPairing(value: PairCode) {
    if (value.expiresAt <= Date.now()) return
    try {
      await navigator.clipboard.writeText(value.code)
      feedback('remote.copied')
    } catch {
      feedback('remote.copyFailed')
    }
  }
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
    revoke,
    refreshDevices,
    canAdd,
    left,
    copyPairing,
    label,
    row,
  }
}

export type RemotePanelModel = ReturnType<typeof useRemotePanel>
