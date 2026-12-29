import type { Grant, PreviewProps } from './types.js'
import { Component, useCallback, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { isOffice, mediaType, OFFICE_LIMIT, viewerKind } from '@pitter/protocol'
import { usePitter, type FileTab, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { sizeText } from '../files/listing.js'
import { ImagePreview } from './ImagePreview.js'
import './preview.css'

const Pdf = lazy(() => import('./PdfPreview.js'))
const Sheet = lazy(() => import('./SheetPreview.js'))
const Word = lazy(() => import('./DocxPreview.js'))
const Hangul = lazy(() => import('./HwpxPreview.js'))
const Slides = lazy(() => import('./PptxPreview.js'))
class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function useGrant(store: PitterStore, { hostId, worktreeId, path }: FileTab) {
  const [grant, set] = useState<Grant | null | undefined>(store.client.files.preview ? undefined : null)
  const [revision, reload] = useState(0)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setInterval> | undefined
    let token: string | undefined
    const files = store.client.files
    function close() {
      active = false
      clearInterval(timer)
      if (token) void files.lease?.(hostId, token, true).catch(() => {})
      token = undefined
    }
    if (!files.preview) return
    void files.preview(hostId, worktreeId, path).then(
      (g) => {
        token = g.token
        if (!active) return close()
        set(g)
        timer = setInterval(
          () =>
            void files.lease?.(hostId, g.token, false).catch(() => {
              if (active) set(null)
            }),
          120000,
        )
      },
      () => {
        if (active) set(null)
      },
    )
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) reload((n) => n + 1)
    }
    window.addEventListener('pageshow', restore)
    window.addEventListener('pagehide', close)
    return () => {
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('pagehide', close)
      close()
    }
  }, [store, hostId, worktreeId, path, revision])
  return {
    grant,
    retry: () => {
      set(undefined)
      reload((n) => n + 1)
    },
  }
}

type Props = { store: PitterStore; tab: FileTab; alternate: boolean; sourceFirst: boolean; children: ReactNode }
export function FilePreview({ store, tab, alternate, sourceFirst, children }: Props) {
  const { hostId, worktreeId, path, diff } = tab
  const { t } = useI18n()
  const { grant, retry } = useGrant(store, tab)
  const [preview, set] = useState(!sourceFirst)
  const local = usePitter(store, (s) => s.hosts.some((h) => h.id === hostId && h.isLocal))
  const open = window.pitter?.openPreview
  const launch = async () => {
    if (!(await open?.({ hostId, worktreeId, path }).catch(() => false)))
      store.notify(new Error(t('preview.openFailed')))
  }
  return (
    <>
      <div className="preview-bar">
        {alternate && (
          <>
            <button className="ui-btn small" aria-pressed={preview} onClick={() => set(true)}>
              {t('file.preview')}
            </button>
            <button className="ui-btn small" aria-pressed={!preview} onClick={() => set(false)}>
              {t(diff ? 'preview.changes' : 'preview.source')}
            </button>
          </>
        )}
        <span>
          {mediaType(path)} {grant && ' · ' + sizeText(grant.size)}
        </span>
        {grant && (
          <a
            className="ui-btn small"
            download={path.split('/').at(-1)}
            referrerPolicy="no-referrer"
            href={grant.url + '?download=1'}
          >
            {t('preview.download')}
          </a>
        )}
        {open && (
          <button
            className="ui-btn small"
            disabled={!local || !viewerKind(path)}
            title={t('preview.openFailed')}
            onClick={() => void launch()}
          >
            {t('preview.open')}
          </button>
        )}
      </div>
      {preview ? (
        <section className="file-preview" aria-label={t('file.preview')}>
          {diff && <small>{t('preview.current')}</small>}
          {grant ? (
            <Viewer key={grant.token} grant={grant} path={path} />
          ) : (
            <p role="status">
              {t(grant === null ? 'preview.missing' : 'preview.loading')}{' '}
              {grant === null && store.client.files.preview && <button onClick={retry}>{t('preview.retry')}</button>}
            </p>
          )}
        </section>
      ) : (
        children
      )}
    </>
  )
}

function Viewer({ grant, path }: Omit<PreviewProps, 'fail'>) {
  const { t } = useI18n()
  const [failed, set] = useState(false)
  const [duration, time] = useState('')
  const kind = viewerKind(path)
  const fail = useCallback(() => set(true), [])
  const props = { grant, path, fail }
  if (!kind) return <p>{t('preview.unsupported')}</p>
  if (kind === 'doc' || kind === 'hwp' || kind === 'ppt') return <p>{t('preview.legacy')}</p>
  if (isOffice(path) && grant.size > OFFICE_LIMIT) return <p>{t('preview.large')}</p>
  const error = (
    <p role="alert">
      {t(kind === 'audio' || kind === 'video' || kind === 'image' ? 'preview.media' : 'preview.failed')}
    </p>
  )
  if (failed) return error
  if (kind === 'video') return <video src={grant.url} controls preload="metadata" playsInline onError={fail} />
  if (kind === 'audio')
    return (
      <>
        <p>
          {path.split('/').at(-1)} {duration}
        </p>
        <audio
          src={grant.url}
          controls
          preload="metadata"
          onError={fail}
          onLoadedMetadata={(e) => {
            const n = Math.floor(e.currentTarget.duration)
            if (Number.isFinite(n)) time(Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'))
          }}
        />
      </>
    )
  if (kind === 'image') return <ImagePreview {...props} />
  const Document = { sheet: Sheet, docx: Word, hwpx: Hangul, pptx: Slides, pdf: Pdf }[kind]
  return (
    <Boundary fallback={error}>
      <Suspense fallback={<p>{t('preview.loading')}</p>}>
        <Document {...props} />
      </Suspense>
    </Boundary>
  )
}
