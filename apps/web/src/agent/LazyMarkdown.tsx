import { lazy, Suspense, useEffect, type ComponentProps } from 'react'
import { useI18n } from '../i18n/index.js'
// The chat composer and queue use these styles even before the first answer.
import './markdown.css'

const loadRenderer = () => import('./Markdown.js').then((m) => ({ default: m.Markdown }))
const Renderer = lazy(loadRenderer)

/** Start fetching after opening a chat, without blocking its first paint. */
export function usePreloadMarkdown(active: boolean) {
  useEffect(() => {
    if (!active) return
    // A failed speculative load must not prevent the real render from trying.
    const preload = () => void loadRenderer().catch(() => undefined)
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(preload, { timeout: 1000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(preload, 0)
    return () => window.clearTimeout(id)
  }, [active])
}

function LoadingReply() {
  const { t } = useI18n()
  return (
    <div className="md" aria-busy="true">
      {t('quick.loading')}
    </div>
  )
}

export function Markdown(props: ComponentProps<typeof Renderer>) {
  return (
    <Suspense fallback={<LoadingReply />}>
      <Renderer {...props} />
    </Suspense>
  )
}
