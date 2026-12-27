import { useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PreviewProps } from './types.js'

export function ImagePreview({ grant, path, fail }: PreviewProps) {
  const { t } = useI18n()
  const [scale, set] = useState(0)
  const [width, measure] = useState(1)
  const image = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number; y: number } | undefined>(undefined)
  const zoom = (factor: number) => {
    const img = image.current
    if (img?.naturalWidth) set(Math.min(8, Math.max(0.05, (img.width / img.naturalWidth) * factor)))
  }
  return (
    <>
      <nav>
        <button aria-label={t('preview.out')} onClick={() => zoom(0.8)}>
          −
        </button>
        <button onClick={() => set(1)}>100%</button>
        <button aria-label={t('preview.in')} onClick={() => zoom(1.25)}>
          +
        </button>
        <button onClick={() => set(0)}>{t('preview.fit')}</button>
      </nav>
      <div
        className="preview-scroll preview-image"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === '+' || e.key === '=') zoom(1.25)
          if (e.key === '-') zoom(0.8)
          if (e.key === '0') set(0)
        }}
        onWheel={(e) => zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop }
        }}
        onLostPointerCapture={() => (drag.current = undefined)}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft = drag.current.x - e.clientX
            e.currentTarget.scrollTop = drag.current.y - e.clientY
          }
        }}
      >
        <img
          ref={image}
          onLoad={(e) => measure(e.currentTarget.naturalWidth)}
          draggable={false}
          alt={path}
          src={grant.url}
          onError={fail}
          style={
            scale
              ? { width: width * scale, maxWidth: 'none', height: 'auto' }
              : { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }
          }
        />
      </div>
    </>
  )
}
