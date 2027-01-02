import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import type { PeerApi, PeerStatus } from '../api/client/hosts-types.js'
import { useI18n } from '../i18n/index.js'

function Scanner({ read, stop }: { read: (text: string) => void; stop: () => void }) {
  const { t } = useI18n()
  const video = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let disposed = false,
      stream: MediaStream | undefined,
      timer: number | undefined
    const release = () => {
      window.clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
    async function start() {
      const el = video.current!
      const { default: decode } = await import('jsqr')
      if (disposed) return
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      if (disposed) return release()
      el.srcObject = stream
      await el.play()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      function scan() {
        if (disposed) return
        canvas.width = el.videoWidth
        canvas.height = el.videoHeight
        if (canvas.width && canvas.height) {
          ctx.drawImage(el, 0, 0)
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
          const qr = decode(image.data, canvas.width, canvas.height)
          if (qr) {
            release()
            read(qr.data)
            return
          }
        }
        timer = window.setTimeout(scan, 250)
      }
      scan()
    }
    start().catch(() => {
      release()
      setFailed(true)
    })
    return () => {
      disposed = true
      release()
    }
  }, [read])
  return (
    <div>
      {failed ? (
        <span role="alert">{t('peers.camera')}</span>
      ) : (
        <video ref={video} muted playsInline style={{ maxWidth: '100%', width: 320 }} />
      )}
      <button onClick={stop}>{t('peers.stop')}</button>
    </div>
  )
}

function preview(text: string) {
  try {
    const { address } = JSON.parse(text)
    if (
      typeof address === 'string' &&
      /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net(?::[0-9]{1,5})?$/i.test(address)
    )
      return new URL(address).host
  } catch {
    // Text that is not a valid invitation has no preview.
  }
  return undefined
}

export function PeerPanel({ api, canInvite }: { api: PeerApi; canInvite: boolean }) {
  const { t, lang } = useI18n()
  const [status, set] = useState<PeerStatus>()
  const [offer, show] = useState<{ text: string; qr: string; expiresAt: number }>()
  const [text, change] = useState('')
  const target = preview(text)
  const [scanning, scan] = useState(false)
  const [unconfirmed, warn] = useState(false)
  const [busy, working] = useState(false)
  const [error, fail] = useState(false)
  const [read] = useState(() => (value: string) => {
    change(value)
    scan(false)
  })
  useEffect(() => {
    let closed = false
    const refresh = () =>
      api.status().then(
        (data) => {
          if (!closed) set(data)
        },
        () => {
          if (!closed) set(undefined)
        },
      )
    void refresh()
    const timer = setInterval(refresh, 5000)
    return () => {
      closed = true
      clearInterval(timer)
    }
  }, [api])
  useEffect(() => {
    if (!offer) return
    const timer = setTimeout(() => show(undefined), Math.max(0, offer.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [offer])
  async function run(fn: () => Promise<void>) {
    fail(false)
    working(true)
    try {
      await fn()
    } catch {
      fail(true)
    } finally {
      working(false)
    }
  }
  const invite = () =>
    run(async () => {
      const data = await api.invite()
      const text = JSON.stringify(data.invite)
      show({ text, qr: await QRCode.toDataURL(text, { margin: 3, width: 240 }), expiresAt: data.expiresAt })
    })
  const join = () =>
    run(async () => {
      const input: unknown = JSON.parse(text.trim())
      set(await api.join(input))
      change('')
      show(undefined)
    })
  const remove = (id: string) =>
    run(async () => {
      const result = await api.remove(id)
      warn(result.notified === false)
      set(result)
    })
  return (
    <section
      style={{ display: 'grid', gap: 10, minWidth: 0, fontSize: 13, lineHeight: 1.5 }}
      data-setting="computerSync"
    >
      <h3 className="settings-caption">{t('peers.title')}</h3>
      <span style={{ color: 'var(--text3)' }}>{t('peers.help')}</span>
      {status?.peers.map((p) => (
        <div key={p.id} className="cleanup-actions" style={{ flexWrap: 'wrap' }}>
          <strong style={{ overflowWrap: 'anywhere' }}>{p.name}</strong>
          {p.phoneReady && <span>{t('peers.phoneReady')}</span>}
          {api.phone && (
            <button
              disabled={busy || (!p.sharingPhone && (!canInvite || p.offline))}
              onClick={() => {
                if (p.sharingPhone || window.confirm(t('peers.phoneConfirm', { name: p.name })))
                  void run(async () => set(await api.phone!(p.id, !p.sharingPhone)))
              }}
            >
              {t(p.sharingPhone ? 'peers.phoneStop' : 'peers.phone')}
            </button>
          )}
          {p.offline && <span>{t('peers.offline')}</span>}
          <span>{p.last ? t('peers.last', { time: new Date(p.last).toLocaleString(lang) }) : t('peers.wait')}</span>
          <button
            disabled={busy}
            onClick={() => {
              if (window.confirm(t('peers.confirmRemove', { name: p.name }))) void remove(p.id)
            }}
          >
            {t('peers.remove')}
          </button>
        </div>
      ))}
      {status && (status.peers.length > 0 || status.setupUntil) && (
        <GroupSetup api={api} status={status} set={set} busy={busy} canInvite={canInvite} run={run} />
      )}
      {status?.projects?.map((project) => (
        <details key={project.id}>
          <summary>
            {project.computer} · {t('peers.projects')} ({project.repos.length})
          </summary>
          <ul style={{ overflowWrap: 'anywhere' }}>
            {project.repos.map((repo, i) => (
              <li key={i}>
                {repo.group && repo.group + ' / '}
                {repo.name}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {status?.conflicts.map((c) => (
        <details key={c.kind + c.id + c.field}>
          <summary>
            {t(c.deleted ? 'peers.deleted' : 'peers.conflict')} · {c.label} · {c.field}
          </summary>
          {c.values.map((v, i) => (
            <pre key={i} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>
              {typeof v === 'string' ? v : JSON.stringify(v)}
            </pre>
          ))}
        </details>
      ))}
      <div className="cleanup-actions" style={{ flexWrap: 'wrap' }}>
        <button disabled={busy || !canInvite} onClick={() => void invite()}>
          {t('peers.invite')}
        </button>
        <button disabled={busy || scanning} onClick={() => scan(true)}>
          {t('peers.scan')}
        </button>
      </div>
      {!canInvite && <small>{t('peers.enable')}</small>}
      {scanning && <Scanner read={read} stop={() => scan(false)} />}
      {offer && (
        <div data-pair-code style={{ display: 'grid', gap: 8 }}>
          <img width={200} height={200} src={offer.qr} alt={t('peers.qr')} />
          <small>{t('peers.expires', { time: new Date(offer.expiresAt).toLocaleTimeString(lang) })}</small>
          <input aria-label={t('peers.invite')} readOnly onFocus={(e) => e.target.select()} value={offer.text} />
          <button onClick={() => show(undefined)}>{t('remote.hideCode')}</button>
        </div>
      )}
      <div className="cleanup-actions" style={{ flexWrap: 'wrap' }}>
        <input
          value={text}
          aria-label={t('peers.paste')}
          placeholder={t('peers.paste')}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => change(e.target.value)}
          style={{ minWidth: 0, flex: 1 }}
        />
        <button disabled={busy || !target} onClick={() => void join()}>
          {t('peers.join')}
        </button>
      </div>
      {target && <strong style={{ overflowWrap: 'anywhere' }}>{t('peers.target', { target })}</strong>}
      {unconfirmed && <span role="alert">{t('peers.unconfirmed')}</span>}
      {error && <span role="alert">{t('peers.error')}</span>}
    </section>
  )
}

function GroupSetup({
  api,
  status,
  set,
  busy,
  canInvite,
  run,
}: {
  api: PeerApi
  status: PeerStatus
  set: (s: PeerStatus) => void
  busy: boolean
  canInvite: boolean
  run: (operation: () => Promise<void>) => Promise<void>
}) {
  const { t, lang } = useI18n()
  const until = status.setupUntil
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <small>{t('peers.groupHelp')}</small>
      {until && (
        <strong role="status">{t('peers.groupActive', { time: new Date(until).toLocaleTimeString(lang) })}</strong>
      )}
      <div className="cleanup-actions">
        <button
          disabled={busy || (!until && !canInvite)}
          onClick={() => void run(async () => set(await api.group(!until)))}
        >
          {t(until ? 'peers.groupStop' : 'peers.group')}
        </button>
      </div>
    </div>
  )
}
