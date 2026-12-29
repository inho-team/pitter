import type { ProjectTerms } from '@pitter/protocol'
export { compareSpeechModel, comparisonLanguages, type SpeechRating } from './speech-ratings.js'

export function encodeMonoWav(samples: Float32Array, rate: number) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const word = (at: number, n: number) => view.setUint16(at, n, true)
  const size = (at: number, n: number) => view.setUint32(at, n, true)
  bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '))
  size(4, bytes.length - 8)
  size(16, 16)
  word(20, 1)
  word(22, 1)
  size(24, rate)
  size(28, rate * 2)
  word(32, 2)
  word(34, 16)
  bytes.set(new TextEncoder().encode('data'), 36)
  size(40, bytes.length - 44)
  samples.forEach((s, i) =>
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, s * (s < 0 ? 32768 : 32767))), true),
  )
  return new Blob([bytes], { type: 'audio/wav' })
}

export function silenceMonitor(rate: number) {
  const width = Math.max(1, Math.round(rate / 20))
  let lastSpeechAt = 0
  let level = 0
  let noise = 0.008
  let clippedUntil = -Infinity
  return {
    feed(samples: Float32Array) {
      const now = performance.now()
      for (let at = 0; at < samples.length; at += width) {
        const frame = samples.subarray(at, at + width)
        let power = 0
        for (const sample of frame) {
          power += sample * sample
          if (Math.abs(sample) >= 0.98) clippedUntil = now + 500
        }
        const rms = Math.sqrt(power / frame.length)
        noise += 0.04 * (Math.min(0.016, rms) - noise)
        const energy = Math.max(0, Math.min(1, (rms - noise) / 0.16))
        level += (energy - level) * (energy > level ? 0.58 : 0.2)
        if (rms > Math.max(0.02, 4 * noise)) lastSpeechAt = now
      }
      return { lastSpeechAt, level, isClipping: now < clippedUntil }
    },
    watch(seconds: number, stop: () => void) {
      const start = performance.now()
      const check = () => {
        const remaining = Math.max(start, lastSpeechAt) + seconds * 1000 - performance.now()
        if (remaining <= 0) stop()
        else timer = setTimeout(check, remaining)
      }
      let timer = setTimeout(check, seconds * 1000)
      return () => clearTimeout(timer)
    },
  }
}

const fillers: Record<string, string> = {
  auto: 'uh+m*|hm+',
  en: 'um+|uh+m*|er+|hm+',
  ko: '으?음+',
  ja: 'えーと?|えっと|あのー',
  zh: '呃+|嗯+',
  yue: '呃+|嗯+',
  de: 'äh+m*|ehm+|hm+',
  es: 'eh?m+|hm+',
  fr: 'euh+|hum+|hm+',
  it: 'ehm+|uhm+|hm+',
  pt: 'hum+|hm+',
  nl: 'uh+m*|ehm*|hm+',
  ru: 'ээ+|эм+',
}

export function spellingPass(personal: ProjectTerms, host: ProjectTerms, language: string, removeFillers: boolean) {
  const terms = new Map<string, string>()
  for (const { term } of host) terms.set(term.toLowerCase(), term)
  for (const { term, heardAs } of personal) {
    const key = (heardAs || term).toLowerCase()
    if (key && !terms.has(key)) terms.set(key, term)
  }
  const words = [...terms.keys()]
    .sort((a, b) => b.length - a.length)
    .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const replace =
    personal.length && words.length ? new RegExp('(?<![a-z0-9_])(?:' + words.join('|') + ')(?![a-z0-9_])', 'giu') : null
  const filler =
    removeFillers && Object.hasOwn(fillers, language)
      ? new RegExp(
          '(^|[,，、]?[ \\t]+|[,，、])(?:' + fillers[language] + ')(?=$|[\\s,，、.!?。])[,，、]?[ \\t]*',
          'gimu',
        )
      : null
  return (text: string) => {
    if (filler) {
      const uppercase = /^\p{Lu}/u.test(text)
      let prior: string
      do {
        prior = text
        text = text.replace(filler, (_, before: string) => (before && /\s/.test(before) ? ' ' : ''))
      } while (text !== prior)
      if (uppercase && text) text = text[0]!.toUpperCase() + text.slice(1)
    }
    return replace ? text.replace(replace, (match) => terms.get(match.toLowerCase()) ?? match) : text
  }
}
