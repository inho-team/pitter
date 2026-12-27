import { useLayoutEffect, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { enableVoiceSend, type VoicePreview } from './assistant-voice.js'

export function AssistantVoiceSend({ store, busy }: { store: PitterStore; busy: boolean }) {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(false)
  const [preview, setPreview] = useState<VoicePreview>()
  const [seconds, setSeconds] = useState<number>()
  const available = !!(window.pitter?.globalVoice && window.pitter.assistantUnlock)
  useLayoutEffect(() => {
    if (!available || !enabled) return
    return enableVoiceSend(store, {
      preview(value) {
        setSeconds(undefined)
        setPreview(value)
      },
      busy,
    })
  }, [available, enabled, store, busy])

  useLayoutEffect(() => {
    if (!preview) return
    if (!enabled || busy) return preview.cancel()
    let timer: ReturnType<typeof setInterval> | undefined
    const start = () => {
      if (timer || !document.hasFocus() || document.hidden) return
      const deadline = Date.now() + 5000
      setSeconds(5)
      timer = setInterval(() => {
        const left = deadline - Date.now()
        if (left < -1000 || document.hidden || !document.hasFocus()) preview.cancel()
        else if (left <= 0) preview.send()
        else setSeconds(Math.ceil(left / 1000))
      }, 250)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter') preview.cancel()
    }
    start()
    window.addEventListener('input', preview.cancel, true)
    window.addEventListener('focus', start)
    window.addEventListener('blur', preview.cancel)
    window.addEventListener('keydown', key, true)
    return () => {
      clearInterval(timer)
      window.removeEventListener('input', preview.cancel, true)
      window.removeEventListener('focus', start)
      window.removeEventListener('blur', preview.cancel)
      window.removeEventListener('keydown', key, true)
    }
  }, [preview, enabled, busy])
  if (!available) return null
  return (
    <div style={{ padding: '6px 12px', fontSize: 13 }}>
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t('assistant.voiceSend')}
      </label>
      {enabled && <div>{t('assistant.voiceHint')}</div>}
      {preview && (
        <div role="status">
          <button type="button" className="ui-btn" onClick={preview.cancel}>
            {t('assistant.voiceCancel')}
          </button>
          {seconds !== undefined && t('assistant.voiceSeconds', { count: seconds })}
          <div style={{ maxHeight: 120, overflow: 'auto', overflowWrap: 'anywhere' }}>{preview.text}</div>
        </div>
      )}
    </div>
  )
}
