import type { VideoJobCreate, VideoStatus } from '@pitter/protocol'
import { useId, useState } from 'react'
import { useI18n } from '../i18n/index.js'

type Props = {
  gpu: NonNullable<VideoStatus['gpu']>
  episode: string
  disabled: boolean
  start: (input: VideoJobCreate) => void
}

export function DesktopTools({ gpu, episode, disabled, start }: Props) {
  const { t } = useI18n()
  const [task, setTask] = useState('speech')
  const [voice, setVoice] = useState('Sohee')
  const [visual, setVisual] = useState('')
  const [motion, setMotion] = useState('')
  const [seed, setSeed] = useState('60217')
  const [character, setCharacter] = useState(false)
  const gpuHost = gpu.host
  const clip = task === 'clip'
  const valid = visual.trim() && motion.trim() && /^\d{1,10}$/.test(seed) && Number(seed) <= 4294967295
  const create = () =>
    start(
      clip
        ? {
            kind: 'clip',
            episode,
            gpuHost,
            visual: visual.trim(),
            motion: motion.trim(),
            seed: Number(seed),
            character,
          }
        : { kind: 'synthesize', episode, gpuHost, voice },
    )
  return (
    <details className="video-desktop">
      <summary>{t('video.gpu', { name: gpu.name })}</summary>
      <div className="video-desktop-fields">
        <label className="video-label">
          {t('video.task')}
          <select className="ui-input video-input" value={task} onChange={(e) => setTask(e.target.value)}>
            <option value="speech">{t('video.kind.synthesize')}</option>
            <option value="clip">{t('video.kind.clip')}</option>
          </select>
        </label>
        {clip ? (
          <>
            <label className="video-label">
              {t('video.visual')}
              <textarea
                className="ui-input video-input"
                maxLength={1200}
                value={visual}
                onChange={(e) => setVisual(e.target.value)}
              />
            </label>
            <label className="video-label">
              {t('video.motion')}
              <textarea
                className="ui-input video-input"
                maxLength={1200}
                value={motion}
                onChange={(e) => setMotion(e.target.value)}
              />
            </label>
            <label className="video-label">
              {t('video.seed')}
              <input
                className="ui-input video-input"
                inputMode="numeric"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
              />
            </label>
            <label className="video-check">
              <input type="checkbox" checked={character} onChange={(e) => setCharacter(e.target.checked)} />
              {t('video.character')}
            </label>
          </>
        ) : (
          <label className="video-label">
            {t('video.qwenVoice')}
            <select className="ui-input video-input" value={voice} onChange={(e) => setVoice(e.target.value)}>
              {['Sohee', 'Ryan', 'Aiden'].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        <p className="video-note">{t(clip ? 'video.clipHint' : 'video.speechHint')}</p>
        <div className="video-actions">
          <button type="button" className="ui-btn primary" disabled={disabled || (clip && !valid)} onClick={create}>
            {t(clip ? 'video.makeClip' : 'video.makeSpeech')}
          </button>
        </div>
      </div>
    </details>
  )
}

export function VoiceControls({ disabled, onStart }: { disabled: boolean; onStart: (voice: string) => void }) {
  const { t } = useI18n()
  const id = useId()
  const [voice, setVoice] = useState('Yuna')
  return (
    <>
      <label className="video-label" htmlFor={id + '-voice'}>
        {t('video.voice')}
      </label>
      <input
        id={id + '-voice'}
        className="ui-input video-input"
        value={voice}
        onChange={(e) => setVoice(e.target.value)}
      />
      <div className="video-actions">
        <button
          type="button"
          className="ui-btn video-ghost"
          disabled={disabled || !voice.trim()}
          onClick={() => onStart(voice.trim())}
        >
          {t('video.synthesize')}
        </button>
      </div>
    </>
  )
}
