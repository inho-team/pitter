import { SKIN_COLORS } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'

/** The card for copying contains no account, device, project or session identifiers and no cost. */
export function UsageCardPreview({
  title,
  subtitle,
  metrics,
  days,
  ends: [first, last],
}: {
  title: string
  subtitle: string
  metrics: [string, string][]
  days: [string, number][]
  /** The first and last day, as shown under the chart. */
  ends: [string, string]
}) {
  const { t } = useI18n()
  // The image is for showing to others, so it uses the skin's dark colors regardless of the theme.
  const c = SKIN_COLORS[usePitterSettings().settings.skin].dark
  const canvas = useRef<HTMLCanvasElement>(null)
  const [result, set] = useState<boolean>()
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = c.canvas
    ctx.fillRect(0, 0, 1200, 660)
    ctx.fillStyle = c.accentText
    ctx.font = 'bold 32px system-ui'
    ctx.fillText('Pitter', 64, 80)
    ctx.fillStyle = c.strong
    ctx.font = 'bold 52px system-ui'
    ctx.fillText(title, 64, 170, 1060)
    ctx.fillStyle = c.muted
    ctx.font = '28px system-ui'
    ctx.fillText(subtitle, 64, 220, 1060)
    metrics.slice(0, 3).forEach(([key, value], i) => {
      ctx.font = '26px system-ui'
      ctx.fillStyle = c.muted
      ctx.fillText(key, 64 + i * 366, 310, 332)
      ctx.font = 'bold 44px system-ui'
      ctx.fillStyle = c.strong
      ctx.fillText(value, 64 + i * 366, 370, 332)
    })
    const max = days.reduce((m, [, v]) => Math.max(m, v), 1)
    const width = 1072 / Math.max(1, days.length)
    ctx.fillStyle = c.accentText
    days.forEach(([, v], i) => {
      if (!v) return
      const height = Math.max(2, (150 * v) / max)
      ctx.fillRect(64 + width * i, 560 - height, Math.max(1, width - 3), height)
    })
    ctx.fillStyle = c.muted
    ctx.font = '24px system-ui'
    ctx.fillText(first, 64, 610)
    ctx.textAlign = 'right'
    ctx.fillText(last, 1136, 610)
    ctx.textAlign = 'left'
  }, [c, title, subtitle, metrics, days, first, last])
  async function copy() {
    const target = canvas.current
    if (!target) return
    try {
      const item = new ClipboardItem({
        'image/png': new Promise<Blob>((resolve, reject) =>
          target.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/png'),
        ),
      })
      await navigator.clipboard.write([item])
      set(true)
    } catch {
      set(false)
    }
  }
  return (
    <div className="history-preview">
      <canvas width={1200} height={660} aria-label={title + ' · ' + subtitle} ref={canvas} />
      <div className="cleanup-actions">
        <button onClick={() => void copy()}>{t('settings.historyImageCopy')}</button>
        {result !== undefined && (
          <small role="status">{t(result ? 'settings.historyImageDone' : 'settings.historyCopyFailed')}</small>
        )}
      </div>
    </div>
  )
}
