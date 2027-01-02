import { ExecutionPanel } from './ExecutionPanel.js'
import { useState } from 'react'
import { PeerPanel } from './PeerPanel.js'
import { msg, type RemotePanelProps, useRemotePanel, type RemotePanelModel } from './use-remote-panel.js'
import { Select } from '../theme/pick.js'
import { formatDateTime, type RemoteSettingsPatch, type RemoteStatus } from '@pitter/protocol'
import { AdminLockSection } from '../admin/AdminLockSection.js'
import { useI18n, serverText } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { CloseIcon } from '../theme/icons.js'
import { CloudflareSection } from './CloudflareSection.js'

/** 폰 접속 관리: 외부 접속 켜기, 주소, 폰 추가(QR·코드), 등록 폰, 폰 크기. 맥의 대화 상자와 폰 화면이 함께 쓴다. */
export function RemotePanel(props: RemotePanelProps & { compact?: boolean }) {
  const model = useRemotePanel(props)
  const { settingsPage, t, status, error, busy, patch, row } = model
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {settingsPage && (
        <div className="prefs-list" data-setting="restore">
          <label>
            <span>
              {t('settings.restore')}
              <small>{t('settings.restoreDesc')}</small>
            </span>
            <RestorePicker status={status} busy={busy} patch={patch} />
          </label>
        </div>
      )}
      {props.local && props.computersFirst && <Computers client={props.client} status={status} />}
      {pairingSection(model, props.compact)}
      {registeredDevices(model, props.computersFirst, props.compact)}
      {!settingsPage && props.compact && (
        <>
          <label style={row}>
            <input
              type="checkbox"
              checked={status?.keepPhoneSize ?? false}
              disabled={!status || busy}
              onChange={(e) => patch({ keepPhoneSize: e.target.checked })}
            />
            <span>{t('remote.keepPhoneSize')}</span>
          </label>
          <label style={{ ...row, opacity: status?.keepPhoneSize ? 0.45 : 1 }}>
            <span style={{ flex: 1 }}>{t('remote.restoreAfter')}</span>
            <input
              aria-label={t('remote.restoreMinutes')}
              type="number"
              min={0}
              max={120}
              key={status?.restoreMinutes}
              defaultValue={status?.restoreMinutes ?? 5}
              disabled={!status || busy || status.keepPhoneSize}
              onBlur={(e) => {
                const n = e.target.value === '' ? -1 : Math.round(Number(e.target.value))
                if (n >= 0 && n <= 120 && n !== status?.restoreMinutes) patch({ restoreMinutes: n })
              }}
              style={{
                width: 72,
                height: 30,
                padding: '0 8px',
                borderRadius: 8,
                border: '1px solid var(--line2)',
                background: 'var(--bg)',
                color: 'var(--text)',
              }}
            />
            <span>{t('remote.minuteUnit')}</span>
          </label>
        </>
      )}
      {error && (
        <div role="alert" style={{ color: 'var(--redtext)', fontSize: 12.5 }}>
          {error}
        </div>
      )}
    </div>
  )
}

function PhoneAddress({ url, compact }: { url: string; compact: boolean }) {
  const { t } = useI18n()
  const address = (
    <span className="mono" style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>
      {url}
    </span>
  )
  return compact ? (
    <details>
      <summary>{t('remote.address')}</summary>
      {address}
    </details>
  ) : (
    <span style={{ display: 'flex', gap: 8 }}>
      <span style={{ color: 'var(--muted)' }}>{t('remote.address')}</span>
      {address}
    </span>
  )
}

function pairingSection(model: RemotePanelModel, compact = false) {
  const { cloudflarePollMs, settingsPage, remote, t, status, cf, setError, busy, updateCloudflare, patch, row } = model
  const tsText =
    status?.tailscale === 'ok'
      ? t('remote.tailscale.ok')
      : status?.tailscale === 'error'
        ? t('remote.tailscale.error', { error: serverText(status.error) ?? '' })
        : t('remote.tailscale.missing')

  return (
    <section
      data-setting="phonePairing"
      className={settingsPage ? 'mobile-pairing' : undefined}
      style={{ display: 'grid', gap: 10 }}
    >
      {settingsPage && <h3 className="settings-caption">{t('settings.phonePairing')}</h3>}
      <label style={row}>
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={!status || busy}
          onChange={(e) => patch({ enabled: e.target.checked })}
        />
        <span style={{ fontWeight: 500 }}>{t('remote.enable')}</span>
      </label>
      {status?.enabled && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
          <span style={{ color: status.tailscale === 'ok' ? 'var(--green)' : 'var(--redtext)' }}>{tsText}</span>
          {status.url && <PhoneAddress url={status.url} compact={compact} />}
        </div>
      )}
      <details open={!!cf?.enabled}>
        <summary style={{ cursor: 'pointer', fontSize: 13, marginBottom: 8 }}>Cloudflare</summary>
        <CloudflareSection
          remote={remote}
          status={cf}
          onStatus={updateCloudflare}
          onError={setError}
          errorText={msg}
          {...(cloudflarePollMs ? { pollMs: cloudflarePollMs } : {})}
        />
      </details>
      {pairingCode(model)}
    </section>
  )
}

function pairingStatus(model: RemotePanelModel) {
  const { setupHint, t, code, setCode, copy, paired, canAdd, left, copyPairing } = model
  return (
    <>
      {!canAdd && (
        <span id={setupHint} role="status" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text3)' }}>
          {t('remote.setupFirst')}
        </span>
      )}
      {paired && <span role="status">{t('remote.paired')}</span>}
      {code && left === 0 && <span role="status">{t('remote.expired')}</span>}
      {code && left > 0 && (
        <div
          data-pair-code
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 16,
            padding: 12,
            borderRadius: 12,
            border: '1px solid var(--line2)',
            background: 'var(--surface)',
          }}
        >
          {code.qr && (
            <img
              src={code.qr}
              alt={t('remote.qr')}
              width={code.url?.includes('#group=') ? 280 : 168}
              height={code.url?.includes('#group=') ? 280 : 168}
              style={{ borderRadius: 8, background: 'var(--qr-bg)' }}
            />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, justifyContent: 'center' }}>
            <span className="mono" style={{ userSelect: 'all', fontSize: 22, letterSpacing: '.14em', fontWeight: 600 }}>
              {code.code}
            </span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {t('remote.expires', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
            </span>
            <div className="cleanup-actions">
              <button onClick={() => void copyPairing(code)}>{t('remote.copyCode')}</button>
              <button onClick={() => setCode(undefined)}>{t('remote.hideCode')}</button>
            </div>
            {copy && <span role="status">{t(copy)}</span>}
            <span style={{ fontSize: 12, color: 'var(--text4)', lineHeight: 1.5 }}>
              {t(code.url?.includes('#group=') ? 'peers.phoneQR' : 'remote.codeHelp')}
            </span>
          </div>
        </div>
      )}
    </>
  )
}

function pairingCode(model: RemotePanelModel) {
  const { setupHint, t, status, cf, code, setCode, busy, setRoute, creating, selected, addPhone, canAdd, label, row } =
    model
  return (
    <>
      <div style={{ ...row, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        {status?.enabled && cf?.enabled && status.url && cf.url ? (
          <label style={row}>
            <span style={label}>{t('remote.route')}</span>
            <Select
              compact
              aria-label={t('remote.route')}
              disabled={creating}
              value={selected ?? ''}
              onChange={(v) => {
                setRoute(v || undefined)
                setCode(undefined)
              }}
              options={[
                { value: '', label: t('remote.autoRoute') },
                { value: 'tailscale', label: 'Tailscale' },
                { value: 'cloudflare', label: 'Cloudflare' },
              ]}
            />
          </label>
        ) : null}
        <button
          className="ui-btn small"
          aria-describedby={canAdd ? undefined : setupHint}
          onClick={addPhone}
          disabled={!canAdd || creating || busy}
        >
          {t(code ? 'remote.newCode' : 'remote.addPhone')}
        </button>
      </div>
      {pairingStatus(model)}
    </>
  )
}

function PracticeApproval({ model }: { model: RemotePanelModel }) {
  const { remote, lang, t } = model
  const [state, set] = useState<'ready' | 'busy' | 'sent' | 'failed'>('ready')
  async function practice() {
    set('busy')
    try {
      const result = await remote.practice(lang)
      set(result.ok ? 'sent' : 'failed')
    } catch {
      set('failed')
    }
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <ActionButton size="small" disabled={state === 'busy'} onClick={() => void practice()}>
        {t('remote.practice')}
      </ActionButton>
      <span role="status" style={{ fontSize: 13, color: 'var(--muted)' }}>
        {t(
          state === 'sent'
            ? 'remote.practiceSent'
            : state === 'failed'
              ? 'remote.practiceFailed'
              : 'remote.practiceHelp',
        )}
      </span>
    </div>
  )
}

function registeredDevices(model: RemotePanelModel, computersFirst = false, compact = false) {
  const { client, local, settingsPage, t, lang, devices, refreshing, revoke, refreshDevices, label, row } = model
  return (
    <>
      <div
        data-setting="phoneDevices"
        className={settingsPage ? 'mobile-pairing' : undefined}
        style={{ display: 'grid', gap: 8 }}
      >
        <div style={{ ...row, justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={label}>{t(settingsPage ? 'settings.phoneDevices' : 'remote.devices')}</span>
          <button disabled={refreshing} onClick={refreshDevices}>
            {t('remote.refreshDevices')}
          </button>
        </div>
        {devices.length === 0 && <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('remote.noDevices')}</span>}
        {devices.map((d) => (
          <div key={d.id} data-device style={{ ...row, paddingLeft: 2 }}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name}</span>
            {local && client.remote.restrict && (
              <label style={row}>
                <input
                  type="checkbox"
                  checked={!!d.restricted}
                  disabled={model.busy}
                  onChange={() => void model.restrict(d)}
                  aria-label={t('remote.restrictPhone', { name: d.name })}
                />
                {t('remote.restricted')}
              </label>
            )}
            {d.lastSeenAt ? (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('remote.lastSeen', { time: formatDateTime(new Date(d.lastSeenAt).getTime(), lang) })}
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('remote.added', { time: formatDateTime(new Date(d.createdAt).getTime(), lang) })}
              </span>
            )}
            <button
              className="icon-btn"
              aria-label={t('remote.remove', { name: d.name })}
              title={t('remote.remove', { name: d.name })}
              disabled={model.busy}
              onClick={() => void revoke(d)}
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--muted)',
              }}
            >
              <CloseIcon size={12} stroke={2.4} />
            </button>
          </div>
        ))}
      </div>
      {local && !computersFirst && <Computers client={client} status={model.status} />}
      {local && settingsPage && devices.length > 0 && <PracticeApproval model={model} />}
      {local && (settingsPage || compact) && (
        <AdminLockSection api={client.adminLock} names={Object.fromEntries(devices.map((d) => [d.id, d.name]))} />
      )}
    </>
  )
}

export type { RemotePanelProps } from './use-remote-panel.js'

export function RestorePicker({
  status,
  busy,
  patch,
}: {
  status: RemoteStatus | undefined
  busy: boolean
  patch: (p: RemoteSettingsPatch) => void
}) {
  const { t } = useI18n()
  const value = !status ? '' : status.keepPhoneSize ? 'keep' : String(status.restoreMinutes)
  const minutes = [...new Set([0, 1, 5, 30, status?.restoreMinutes ?? 5])].sort((a, b) => a - b)
  return (
    <Select
      compact
      aria-label={t('settings.restore')}
      value={value}
      disabled={!status || busy}
      onChange={(v) =>
        patch(v === 'keep' ? { keepPhoneSize: true } : { keepPhoneSize: false, restoreMinutes: Number(v) })
      }
      options={[
        { value: 'keep', label: t('settings.restore.keep') },
        ...minutes.map((m) => ({
          value: String(m),
          label: m === 0 ? t('settings.restore.now') : t('settings.restore.after', { n: m }),
        })),
      ]}
    />
  )
}

function Computers({ client, status }: { client: RemotePanelProps['client']; status: RemoteStatus | undefined }) {
  return (
    <>
      {client.remote.peers && <PeerPanel api={client.remote.peers} canInvite={!!status?.url} />}
      {client.remote.execution && <ExecutionPanel api={client.remote.execution} canInvite={!!status?.url} />}
    </>
  )
}
