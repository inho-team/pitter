export const comparisonLanguages =
  'af ar az be bg bs ca cs cy da de el en es et fa fi fr gl he hi hr hu hy id is it ja kk kn ko lt lv mi mk mr ms ne nl no pl pt ro ru sk sl sr sv sw ta th tl tr uk ur vi zh'.split(
    ' ',
  )

type Tier = 1 | 2 | 3 | 4 | 5
export type SpeechRating =
  | { kind: 'unsupported' | 'unmeasured' }
  | {
      kind: 'rated'
      tier: Tier
      errorRate: {
        language: string
        percent: number
        metric: 'cer' | 'wer'
        test: 'librispeech' | 'fleurs'
        clips: number
        measuredOn: string
      }
    }

type Profile = {
  streaming: boolean
  languages: readonly string[]
  results?: Record<string, [percent: number, tier: Tier, measuredOn?: string]>
}

// Recorded results from the existing model comparison API. English uses the
// 73-clip LibriSpeech set. All other measurements used five FLEURS clips.
const cloud = { streaming: false, languages: comparisonLanguages }
const profiles: Record<string, Profile> = {
  'openai-gpt-transcribe': cloud,
  'openai-compatible': cloud,
  'openai-gpt-4o-mini-transcribe': cloud,
  'openai-gpt-4o-transcribe': cloud,
  'zipformer-bilingual-zh-en': { streaming: true, languages: ['en', 'zh'] },
  'paraformer-bilingual-zh-en': { streaming: true, languages: ['en', 'zh'] },
  'zipformer-streaming-en-20m': { streaming: true, languages: ['en'] },
  'zipformer-streaming-zh-14m': { streaming: true, languages: ['zh'] },
  'zipformer-streaming-korean': { streaming: true, languages: ['ko'] },
  'parakeet-tdt-ctc-0.6b-ja-int8': { streaming: false, languages: ['ja'] },
  'parakeet-unified-en-0.6b': { streaming: true, languages: ['en'], results: { en: [2.8, 5, '2026-11-12'] } },
  'parakeet-tdt-0.6b-v2-int8': { streaming: false, languages: ['en'], results: { en: [2.8, 5, '2026-11-06'] } },
  'parakeet-tdt-0.6b-v3-int8': {
    streaming: false,
    languages: 'bg cs da de el en es et fi fr hr hu it lt lv nl pl pt ro ru sk sl sv uk'.split(' '),
    results: {
      de: [2.2, 5, '2026-11-06'],
      en: [3.7, 4, '2026-11-06'],
      es: [1.7, 5, '2026-11-06'],
      fr: [8.3, 3],
      pt: [11.3, 2],
      ru: [3.4, 4, '2026-11-06'],
    },
  },
  'whisper-tiny': {
    streaming: false,
    languages: comparisonLanguages,
    results: {
      de: [10, 3],
      en: [13, 2],
      es: [13.6, 2],
      fr: [52.3, 1],
      ja: [69.3, 1],
      ko: [24.9, 1],
      pt: [31.1, 1],
      ru: [38.2, 1],
      tr: [49.5, 1],
      zh: [47.5, 1],
    },
  },
  'whisper-large-v3-turbo': {
    streaming: false,
    languages: [...comparisonLanguages, 'yue'],
    results: {
      de: [1.1, 5],
      en: [4.5, 4],
      es: [1.7, 5],
      fr: [5.3, 4],
      ja: [7.4, 3],
      ko: [2.6, 5],
      pt: [8.5, 3],
      ru: [3.4, 4],
      tr: [7.7, 3],
      zh: [9.4, 3],
    },
  },
  'sense-voice-zh-en-ja-ko-yue': {
    streaming: false,
    languages: ['en', 'ja', 'ko', 'zh', 'yue'],
    results: { en: [6.9, 3], ja: [10.7, 2], ko: [10, 3], zh: [12.9, 2] },
  },
  'nemotron-3.5-asr-streaming-0.6b': {
    streaming: true,
    languages: 'ar bg cs da de en es et fi fr hi hr hu it ja ko nl pl pt ro ru sk sv tr uk vi zh'.split(' '),
    results: {
      de: [5.6, 4],
      en: [5.3, 4],
      es: [2.5, 5],
      fr: [9.8, 3],
      ja: [17.2, 2],
      ko: [11.8, 2],
      pt: [13.2, 2],
      ru: [14.6, 2],
      tr: [14.3, 2],
      zh: [17.3, 2],
    },
  },
}

export function compareSpeechModel(
  id: string,
  language: string,
): { streaming: boolean; quality: SpeechRating } | undefined {
  if (!Object.hasOwn(profiles, id)) return
  const { streaming, languages, results } = profiles[id]!
  if (!languages.includes(language)) return { streaming, quality: { kind: 'unsupported' } }
  const score = results?.[language]
  if (!score) return { streaming, quality: { kind: 'unmeasured' } }
  const [percent, tier, measuredOn = '2026-11-09'] = score
  const english = language === 'en'
  return {
    streaming,
    quality: {
      kind: 'rated',
      tier,
      errorRate: {
        language,
        percent,
        measuredOn,
        metric: ['ja', 'ko', 'zh'].includes(language) ? 'cer' : 'wer',
        test: english ? 'librispeech' : 'fleurs',
        clips: english ? 73 : 5,
      },
    },
  }
}
