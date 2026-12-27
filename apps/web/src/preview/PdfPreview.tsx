import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PreviewProps } from './types.js'
import { useI18n } from '../i18n/index.js'

GlobalWorkerOptions.workerSrc = worker
export default function PdfPreview({ grant, fail }: PreviewProps) {
  const { t } = useI18n()
  const [pdf, set] = useState<PDFDocumentProxy>()
  const [page, go] = useState(1)
  const [rotation, rotate] = useState(0)
  const [scale, zoom] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let live = true
    const task = getDocument({
      url: grant.url,
      disableAutoFetch: true,
      disableStream: true,
      rangeChunkSize: 256 * 1024,
      maxImageSize: 16_000_000,
      useWasm: false,
      enableXfa: false,
    })
    void task.promise.then(
      (doc) => {
        if (live) set(doc)
      },
      () => {
        if (live) fail()
      },
    )
    return () => {
      live = false
      void task.destroy().catch(() => {})
    }
  }, [grant, fail])
  useEffect(() => {
    if (!pdf) return
    let live = true
    let cancel: () => void = () => {}
    void pdf
      .getPage(page)
      .then(async (p) => {
        const target = canvas.current
        if (!target || !live) return
        const viewport = p.getViewport({ scale, rotation: (p.rotate + rotation) % 360 })
        if (!(
          viewport.width > 0 &&
          viewport.height > 0 &&
          viewport.width * viewport.height <= 24_000_000 &&
          Math.max(viewport.width, viewport.height) <= 16384
        ))
          throw new Error('Page too large')
        target.width = viewport.width
        target.height = viewport.height
        const render = p.render({ canvas: target, viewport })
        cancel = () => render.cancel()
        await render.promise
        p.cleanup()
      })
      .catch(() => {
        if (live) fail()
      })
    return () => {
      live = false
      cancel()
    }
  }, [pdf, page, scale, rotation, fail])
  if (!pdf) return <p>{t('preview.loading')}</p>
  return (
    <>
      <nav>
        <button disabled={page === 1} onClick={() => go(page - 1)}>
          {t('preview.previous')}
        </button>
        {page} / {pdf.numPages}
        <button disabled={page >= pdf.numPages} onClick={() => go(page + 1)}>
          {t('preview.next')}
        </button>
        <button aria-label={t('preview.out')} disabled={scale <= 0.25} onClick={() => zoom(scale - 0.25)}>
          −
        </button>
        {scale * 100}%
        <button aria-label={t('preview.in')} disabled={scale >= 4} onClick={() => zoom(scale + 0.25)}>
          +
        </button>
        <button onClick={() => rotate(rotation + 90)}>{t('preview.rotate')}</button>
      </nav>
      <div className="preview-scroll">
        <canvas ref={canvas} />
      </div>
    </>
  )
}
