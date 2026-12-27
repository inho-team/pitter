import { useEffect, useState } from 'react'
import type { AppUpdate } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon } from '../theme/icons.js'

export function useAppUpdate() {
  const [news, setNews] = useState<AppUpdate>()
  const api = window.pitter?.updates ?? window.pitter?.desktopOptions
  useEffect(() => {
    if (!api?.onUpdate) return
    let heard = false
    let live = true
    const off = api.onUpdate((next) => {
      heard = true
      setNews(next)
    })
    // Found before the screen opened. If newer news arrived while reading, that is the right one.
    api.get().then(
      (s) => {
        if (live && !heard) setNews(s?.update)
      },
      () => {},
    )
    return () => {
      live = false
      off()
    }
  }, [api])
  const until = news?.snoozedUntil
  const [expired, setExpired] = useState<string>()
  useEffect(() => {
    if (!until) return
    const timer = setTimeout(() => setExpired(until), Math.max(0, Date.parse(until) - Date.now()))
    return () => clearTimeout(timer)
  }, [until])
  const snoozed = until && until !== expired
  const visible =
    news &&
    !!api?.act &&
    (news.store || (!!news.version && (news.mandatory || (!snoozed && (!news.muted || news.phase === 'verified')))))
  return { api, news, visible }
}

/** Old desktop versions still ask through check(). New ones keep only a quiet reminder. */
export function AppUpdateTool({ notify }: { notify(e: unknown): void }) {
  const { t } = useI18n()
  const { api, news, visible } = useAppUpdate()
  if (!api || !news?.version || visible || news.store) return null
  const label = t(news.ready ? 'appUpdate.ready' : 'appUpdate.found', { version: news.version })
  return (
    <div className="status-tool">
      <button
        disabled={news.phase === 'downloading' || news.phase === 'installing'}
        aria-label={label}
        title={label}
        data-update-action="check"
        data-on
        onClick={() => void api.check().catch(notify)}
      >
        <ArrowUpIcon size={16} />
        {!api.act && (
          <span>
            Pitter {news.version}
            {news.phase === 'downloading' && ` · ${news.progress ?? 0}%`}
          </span>
        )}
      </button>
    </div>
  )
}
