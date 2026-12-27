import { useDevicePane, type DevicePaneModel, type DevicePaneProps } from './use-device-pane.js'
import { DEVICE_TEXT_MAX, type DeviceInput, type DeviceStatus } from '@pitter/protocol'
import { createContext, useContext, type ReactNode } from 'react'
import { deviceFrameKind, fitDeviceFrame, type DeviceFrame } from './device-frame.js'
import { deviceLabel, deviceSource } from '../logs/LogPane.js'
import { useI18n, serverText } from '../i18n/index.js'
import {
  BackIcon,
  CopyIcon,
  HomeIcon,
  LogIcon,
  KeyboardIcon,
  LockIcon,
  MoreIcon,
  PhoneIcon,
  PowerIcon,
  RecentsIcon,
  RotateIcon,
  VolumeDownIcon,
  VolumeUpIcon,
} from '../theme/icons.js'
import { containRect, turnedSize, type Size } from './device-input.js'
import { KeySink } from './KeySink.js'

type DeviceTranslate = ReturnType<typeof useI18n>['t']

/** Phones get a thin border to use as much of the screen width as possible. */
const PHONE_BEZEL = 5
const STAGE_PAD = 24
/** The portrait phone ratio used when the size is unknown. */
const DEFAULT_SCREEN: Size = { width: 9, height: 19.5 }

/**
 * Device tab body: toolbar + the screen (canvas) inside a device frame. Opens a screen session, receives images over the device WS and draws them,
 * and sends mouse, wheel and keys as DeviceInput. With mobile, opens at phone size and puts the toolbar at the bottom.
 * deps is where tests inject fake createImageBitmap and VideoDecoder (the browser's own are used otherwise).
 */
export function DevicePane(props: DevicePaneProps) {
  const model = useDevicePane(props)
  const { tab, active, mobile, t, status, confirming, setConfirming, live, shutdown } = model
  const toolbar = deviceToolbar(model)
  return (
    <div
      data-device-pane={tab.id}
      data-active={active || undefined}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {!mobile && toolbar}
      {confirming && (
        <div
          role="alertdialog"
          aria-label={t('device.shutdown')}
          style={{
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            fontSize: 12.5,
            background: 'var(--menu)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <span style={{ flex: 1, color: 'var(--text3)' }}>{t('device.shutdownWarn')}</span>
          <button onClick={() => setConfirming(false)} style={smallBtn}>
            {t('device.cancel')}
          </button>
          <button onClick={shutdown} style={{ ...smallBtn, background: '#F2685E', color: '#1A1408', border: 'none' }}>
            {t('device.shutdownNow')}
          </button>
        </div>
      )}
      {live && status.blocked && (
        <div
          role="alert"
          style={{
            flex: 'none',
            padding: '8px 12px',
            fontSize: 12.5,
            color: 'var(--text)',
            background: 'var(--menu)',
            borderBottom: '1px solid var(--line)',
            wordBreak: 'keep-all',
          }}
        >
          {t('device.blocked')}
        </div>
      )}
      {deviceStage(model)}
      {mobile && toolbar}
    </div>
  )
}

function deviceLayout(model: DevicePaneModel) {
  const { tab, mobile, status, screen, stageSize, turn } = model
  // ── Layout ──
  const aspect =
    screen || (status.width && status.height)
      ? turnedSize(screen ?? { width: status.width!, height: status.height! }, turn)
      : DEFAULT_SCREEN
  const pad = mobile ? 4 : STAGE_PAD
  const box = stageSize && { width: stageSize.width - 2 * pad, height: stageSize.height - 2 * pad }
  const frame = box && !mobile ? fitDeviceFrame(box, aspect, deviceFrameKind(tab.title, aspect)) : undefined
  const bezel = frame?.bezel ?? (mobile ? PHONE_BEZEL : 10)
  const radius = frame ? { outer: frame.outerRadius, inner: frame.innerRadius } : { outer: mobile ? 22 : 44, inner: 34 }
  if (mobile) radius.inner = 17
  const fit =
    frame?.screen ?? (box && containRect({ width: box.width - 2 * bezel, height: box.height - 2 * bezel }, aspect))
  return { pad, frame, bezel, radius, fit, aspect }
}

function hardwareButtons(model: DevicePaneModel) {
  const { store, tab, mobile, t, local, status, copied, setConfirming, live, send, copyId } = model
  const hardware = (name: Extract<DeviceInput, { type: 'button' }>['name'], label: string, icon: ReactNode) => (
    <ToolButton label={label} disabled={!live} onClick={() => send({ type: 'button', name })}>
      {icon}
    </ToolButton>
  )
  const rotateButton = (
    <ToolButton label={t('device.rotate')} disabled={!live} onClick={() => send({ type: 'rotate' })}>
      <RotateIcon size={15} />
    </ToolButton>
  )
  const extraButtons = (
    <>
      {!mobile && hardware('volumeDown', t('device.volumeDown'), <VolumeDownIcon size={15} />)}
      {!mobile && hardware('volumeUp', t('device.volumeUp'), <VolumeUpIcon size={15} />)}
      {!mobile && hardware('lock', t('device.lock'), <LockIcon size={15} />)}
      {!mobile && local && (
        <ToolButton
          label={t('device.logs')}
          onClick={() =>
            store.openLog(deviceSource(tab.deviceId), deviceLabel({ platform: tab.platform, name: tab.title }))
          }
        >
          <LogIcon size={15} />
        </ToolButton>
      )}
      <ToolButton label={copied ? t('device.copied') : t('device.copyId')} onClick={copyId}>
        <CopyIcon size={15} />
      </ToolButton>
      {!status.physical && (
        <ToolButton label={t('device.shutdown')} danger onClick={() => setConfirming(true)}>
          <PowerIcon size={15} />
        </ToolButton>
      )}
    </>
  )
  return { hardware, rotateButton, extraButtons }
}

function deviceToolbar(model: DevicePaneModel) {
  const { tab, mobile, t, unsupported, status, typing, more, setMore, keysRef, live, compact } = model
  const { hardware, rotateButton, extraButtons } = hardwareButtons(model)
  const toolbar = (
    <ToolSize.Provider value={mobile ? 40 : 28}>
      <div
        role="toolbar"
        aria-label={tab.title}
        style={{
          flex: 'none',
          background: 'var(--panel)',
          [mobile ? 'borderTop' : 'borderBottom']: '1px solid var(--line)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: mobile ? 48 : 40, padding: '0 10px' }}>
          <PhoneIcon size={15} style={{ color: 'var(--accent)' }} />
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {tab.title}
          </span>
          <span
            data-device-state={unsupported ? 'unsupported' : status.state}
            style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}
          >
            {typing && live ? t('device.keyboardOn') : stateLabel(status.state, t)}
          </span>
          <div style={{ flex: 1 }} />
          {hardware('home', t('device.home'), <HomeIcon size={15} />)}
          {tab.platform === 'android' && hardware('back', t('device.back'), <BackIcon size={15} />)}
          {tab.platform === 'android' && !mobile && hardware('recents', t('device.recents'), <RecentsIcon size={15} />)}
          {!compact && rotateButton}
          <ToolButton
            label={t('device.keyboard')}
            disabled={!live}
            pressed={typing}
            onClick={() => (typing ? keysRef.current?.blur() : keysRef.current?.focus())}
          >
            <KeyboardIcon size={15} />
          </ToolButton>
          {!compact && extraButtons}
          {compact && (
            <ToolButton label={t('device.more')} pressed={more} onClick={() => setMore((m) => !m)}>
              <MoreIcon size={15} />
            </ToolButton>
          )}
        </div>
        {compact && more && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 4,
              height: mobile ? 48 : 40,
              padding: '0 10px',
            }}
          >
            {rotateButton}
            {extraButtons}
          </div>
        )}
      </div>
    </ToolSize.Provider>
  )
  return toolbar
}

function deviceStage(model: DevicePaneModel) {
  const {
    tab,
    t,
    unsupported,
    status,
    openError,
    notice,
    typing,
    setTyping,
    canvasRef,
    stageRef,
    keysRef,
    live,
    turn,
    reopen,
    send,
    onPointer,
    onWheel,
  } = model
  const { pad, frame, bezel, radius, fit, aspect } = deviceLayout(model)
  const overlay = overlayOf({ status, unsupported, openError, t })
  return (
    <div
      ref={stageRef}
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: pad,
        background: 'var(--bg)',
      }}
    >
      <KeySink
        ref={keysRef}
        live={live}
        label={t('device.keyboard')}
        textMax={DEVICE_TEXT_MAX}
        pasteWhole
        codes={tab.platform === 'android'}
        onInput={send}
        onTyping={setTyping}
      />
      <div
        style={{
          position: 'relative',
          padding: bezel,
          borderRadius: radius.outer,
          background: '#0B0B0C',
          border: `1px solid ${typing && live ? 'var(--accent)' : 'var(--line3)'}`,
          boxShadow: '0 18px 48px rgba(0,0,0,.45)',
          ...(fit ? {} : { height: '100%', aspectRatio: `${aspect.width} / ${aspect.height}`, maxWidth: '100%' }),
        }}
      >
        {frame && aspect.width <= aspect.height && <SideButtons frame={frame} />}
        {turn && fit && <div style={{ width: fit.width, height: fit.height }} />}
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => onPointer('begin', e)}
          onPointerMove={(e) => onPointer('move', e)}
          onPointerUp={(e) => onPointer('end', e)}
          onPointerCancel={(e) => onPointer('end', e)}
          onWheel={onWheel}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            display: 'block',
            ...(turn && fit
              ? {
                  // Images arrive in portrait. They are centered in place and rotated upright.
                  ...turnedSize(fit, turn),
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: `translate(-50%, -50%) rotate(${turn}deg)`,
                }
              : { width: fit ? fit.width : '100%', height: fit ? fit.height : '100%' }),
            borderRadius: radius.inner,
            background: '#000',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            WebkitTouchCallout: 'none',
            cursor: live ? 'pointer' : 'default',
          }}
        />
        {overlay && (
          <div
            style={{
              position: 'absolute',
              inset: bezel,
              borderRadius: radius.inner,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: 16,
              textAlign: 'center',
              // Sits on a dark device screen regardless of the theme.
              background: 'rgba(0,0,0,.62)',
              color: '#ECECEE',
              fontSize: 13,
              wordBreak: 'keep-all',
              overflowWrap: 'anywhere',
            }}
          >
            <span role="status">{overlay.text}</span>
            {overlay.reopen && (
              <button
                onClick={reopen}
                style={{ ...smallBtn, height: 32, padding: '0 14px', color: 'inherit', border: '1px solid #6A6A6E' }}
              >
                {t('device.reopen')}
              </button>
            )}
          </div>
        )}
      </div>
      {notice && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '6px 12px',
            borderRadius: 8,
            fontSize: 12.5,
            background: 'var(--menu)',
            border: '1px solid var(--line3)',
            whiteSpace: 'nowrap',
          }}
        >
          {noticeText(notice, t)}
        </div>
      )}
    </div>
  )
}

/** The buttons on the phone's sides (action and two volume on the left, power on the right). They cannot be pressed. */
function SideButtons({ frame }: { frame: DeviceFrame }) {
  if (!frame.button) return null
  const h = frame.screen.height + 2 * frame.bezel
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
  const volume = clamp(h * 0.08, 34, 64)
  const buttons = [
    { side: 'left', top: 0.16, height: clamp(h * 0.04, 18, 34) },
    { side: 'left', top: 0.24, height: volume },
    { side: 'left', top: 0.33, height: volume },
    { side: 'right', top: 0.24, height: clamp(h * 0.095, 42, 76) },
  ] as const
  return buttons.map((b) => (
    <span
      key={b.side + b.top}
      aria-hidden="true"
      data-side-button={b.side}
      style={{
        position: 'absolute',
        [b.side]: -frame.button - 1,
        top: b.top * h,
        width: frame.button,
        height: b.height,
        // The device frame is black regardless of the theme.
        background: '#4B4B4B',
        borderRadius: b.side === 'left' ? '2px 0 0 2px' : '0 2px 2px 0',
      }}
    />
  ))
}

/** Tool button size: larger on phones for fingers. */
const ToolSize = createContext(28)

const smallBtn = {
  height: 28,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12.5,
  color: 'var(--text)',
} as const

function ToolButton(p: {
  label: string
  disabled?: boolean
  danger?: boolean
  pressed?: boolean
  onClick(): void
  children: ReactNode
}) {
  const size = useContext(ToolSize)
  return (
    <button
      aria-label={p.label}
      title={p.label}
      // Keeps the press from moving focus and closing the keyboard (click handles the press).
      onPointerDown={(e) => e.preventDefault()}
      disabled={p.disabled}
      {...(p.pressed !== undefined ? { 'aria-pressed': p.pressed } : {})}
      onClick={p.onClick}
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: p.danger ? 'var(--redtext)' : 'var(--text3)',
        background: p.pressed ? 'var(--line)' : 'transparent',
        opacity: p.disabled ? 0.4 : 1,
        cursor: p.disabled ? 'default' : 'pointer',
      }}
    >
      {p.children}
    </button>
  )
}

function stateLabel(state: DeviceStatus['state'], t: DeviceTranslate): string {
  return t(`device.badge.${state}`)
}

/** Text per code (suited to the English screen too). Unknown codes use the server's text, or a generic one without it. */
function errorText(s: DeviceStatus, t: DeviceTranslate): string {
  const key = `device.error.${s.code}`
  if (s.code && t.hasKey(key)) return t(key)
  return serverText(s.message) ?? t('device.status.error')
}

function noticeText(code: string, t: DeviceTranslate): string {
  const key = `device.notice.${code}`
  return t.hasKey(key) ? t(key) : code
}

function overlayOf(p: {
  status: DeviceStatus
  unsupported: boolean
  openError: string | undefined
  t: DeviceTranslate
}): { text: string; reopen: boolean } | undefined {
  const { status, t } = p
  if (p.unsupported) return { text: t('device.unsupported'), reopen: false }
  if (p.openError) return { text: p.openError, reopen: true }
  switch (status.state) {
    case 'live':
      return undefined
    case 'starting':
      return { text: t('device.status.starting'), reopen: false }
    case 'reconnecting':
      return { text: t('device.status.reconnecting'), reopen: true }
    case 'disconnected':
      return { text: t('device.status.disconnected'), reopen: true }
    case 'error':
      return { text: errorText(status, t), reopen: true }
  }
}
