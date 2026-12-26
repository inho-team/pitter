import { CacheItem, type CacheRequest, type CacheSize, type HostSummary, type TidyResource } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { sizeText } from '../chrome/MachineTools.js'
import { useI18n } from '../i18n/index.js'

export type Extra = { host: string; item: TidyResource }
export const extraKey = (x: Extra) => JSON.stringify([x.host, x.item])
type Props = { api: PitterStore['client']['worktrees']; hosts: HostSummary[]; items: Extra[]; refresh: () => void }
export function TidyResources({ api, items, hosts, refresh }: Props) {
  const { t } = useI18n()
  const [selected, pick] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState(false)
  const chosen = items.filter((x) => selected.includes(extraKey(x)))
  async function remove() {
    setBusy(true)
    fail(false)
    try {
      for (const { host, item } of chosen) if (!(await api.tidy!(host, item)).removed) fail(true)
    } catch {
      fail(true)
    } finally {
      pick([])
      setBusy(false)
      refresh()
    }
  }
  return (
    <>
      {items.map((x) => {
        const { host, item } = x
        const key = extraKey(x)
        return (
          <label key={key} style={{ display: 'block', overflowWrap: 'anywhere' }}>
            <input
              type="checkbox"
              disabled={busy}
              checked={selected.includes(key)}
              onChange={(e) => pick(e.target.checked ? [...selected, key] : selected.filter((v) => v !== key))}
            />
            {hosts.find((h) => h.id === host)?.name} ·{' '}
            {item.kind === 'branch'
              ? t('tidy.branch') + ' ' + item.repoId + ' / ' + item.branch + ' ' + item.head.slice(0, 10)
              : t('tidy.server') + ' ' + item.process + ' :' + item.port + ' (PID ' + item.pid + ')'}
          </label>
        )
      })}
      {items.length > 0 && (
        <button className="ui-btn danger" disabled={busy || !chosen.length} onClick={() => void remove()}>
          {t('tidy.extraRun', { n: chosen.length })}
        </button>
      )}
      {error && <p role="alert">{t('tidy.unavailable')}</p>}
      {api.sizes && hosts.map((host) => <Space key={host.id} api={api} host={host} />)}
    </>
  )
}
function Space({ api, host }: { api: Props['api']; host: HostSummary }) {
  const { t } = useI18n()
  const [busy, working] = useState(false)
  const [error, fail] = useState(false)
  const [trees, set] = useState<{ name: string; bytes: number }[]>([])
  const [sizes, put] = useState<Partial<Record<CacheRequest['item'], CacheSize>>>({})
  async function scan() {
    working(true)
    fail(false)
    set([])
    put({})
    try {
      await api.sizes!(host.id).then(set, () => fail(true))
      if (host.daemon?.state === 'connected' && api.cache)
        for (const item of CacheItem.options) {
          const size = await api.cache(host.id, { item, remove: false })
          if (size.bytes) put((s) => ({ ...s, [item]: size }))
        }
    } catch {
      fail(true)
    } finally {
      working(false)
    }
  }
  async function clear(item: CacheRequest['item'], token: string) {
    working(true)
    try {
      const size = await api.cache!(host.id, { item, token, remove: true })
      put((s) => ({ ...s, [item]: size }))
    } catch {
      fail(true)
    } finally {
      working(false)
    }
  }
  return (
    <details>
      <summary>
        {t('tidy.disk')} · {host.name}
      </summary>
      <button disabled={busy} className="ui-btn" onClick={() => void scan()}>
        {t('tidy.measure')}
      </button>
      {trees.map((w, i) => (
        <div key={i}>
          {w.name} · {sizeText(w.bytes)}
        </div>
      ))}
      {CacheItem.options.map((item) => {
        const size = sizes[item]
        if (!size) return null
        return (
          <div key={item}>
            {item} · {sizeText(size.bytes)}{' '}
            {size.removable && (
              <button className="ui-btn danger" disabled={busy} onClick={() => void clear(item, size.token)}>
                {t('tidy.clear')}
              </button>
            )}
          </div>
        )
      })}
      {error && <p role="alert">{t('tidy.unavailable')}</p>}
    </details>
  )
}
