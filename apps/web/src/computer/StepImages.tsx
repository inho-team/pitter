import { TimelineComparison, type TimelineStep } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ShieldIcon } from '../theme/icons.js'

// Only the authenticated screen response can supply a pair. Never use a live screen
// frame or a neighboring row, which may be from a different app or hidden by a filter.
export function StepImages({ event }: { event: TimelineStep }) {
  const { t } = useI18n()
  const [overlay, setOverlay] = useState(false)
  const [blend, setBlend] = useState(50)
  const [failed, setFailed] = useState(false)
  const pair = event.shot !== 'withheld' && TimelineComparison.safeParse(event)
  if (!pair || !pair.success) {
    const reason =
      'reason' in event && (event.reason === 'secure' || event.reason === 'locked') ? event.reason : 'privacy'
    return (
      <small>
        <ShieldIcon size={16} />
        {t(`timeline.shot.${reason}`)}
      </small>
    )
  }
  if (failed) return <small role="status">{t('timeline.imageError')}</small>
  const { before, after } = pair.data.shot
  return (
    <div className="audit-images">
      <div className="audit-image-controls">
        <button aria-pressed={overlay} onClick={() => setOverlay((v) => !v)}>
          {t('timeline.overlay')}
        </button>
        {overlay && (
          <input
            type="range"
            min={0}
            max={100}
            aria-label={t('timeline.blend')}
            value={blend}
            onChange={(e) => setBlend(e.currentTarget.valueAsNumber)}
          />
        )}
      </div>
      <div className="audit-pair" data-overlay={overlay}>
        <figure>
          <figcaption>{t('timeline.before')}</figcaption>
          <img
            alt={t('timeline.before')}
            src={'data:image/jpeg;base64,' + before}
            draggable={false}
            onError={() => setFailed(true)}
          />
        </figure>
        <figure>
          <figcaption>{t('timeline.after')}</figcaption>
          <img
            alt={t('timeline.after')}
            src={'data:image/jpeg;base64,' + after}
            draggable={false}
            style={{ opacity: overlay ? blend / 100 : 1 }}
            onError={() => setFailed(true)}
          />
        </figure>
      </div>
    </div>
  )
}
