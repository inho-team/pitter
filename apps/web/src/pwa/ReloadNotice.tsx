import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import './reload-notice.css'

// A language switch also installs a worker, without changing the build.
function language(worker: ServiceWorker) {
  return new URL(worker.scriptURL).searchParams.get('lang')
}

export function ReloadNotice({ workers }: { workers: ServiceWorkerContainer | undefined }) {
  const { t } = useI18n()
  const [notice, setNotice] = useState<'pwa.updated' | 'pwa.loadFailed'>()
  useEffect(() => {
    let controller = workers?.controller
    function changed() {
      const next = workers?.controller
      // The first installation claims the current page too.
      if (controller && next && next !== controller && language(next) === language(controller)) {
        setNotice('pwa.updated')
      }
      controller = next
    }
    // Keep the original rejection so the nearest error boundary can still log it.
    const failed = () => setNotice('pwa.loadFailed')
    workers?.addEventListener('controllerchange', changed)
    window.addEventListener('vite:preloadError', failed)
    return () => {
      workers?.removeEventListener('controllerchange', changed)
      window.removeEventListener('vite:preloadError', failed)
    }
  }, [workers])
  if (!notice) return null
  return (
    <aside className="pwa-reload" role="status">
      <span>{t(notice)}</span>
      <button onClick={() => location.reload()}>{t('errors.reload')}</button>
      <button onClick={() => setNotice(undefined)}>{t('tidy.later')}</button>
    </aside>
  )
}
