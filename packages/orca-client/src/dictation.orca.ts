export { encodeMonoWav } from 'orca-source/renderer/src/components/settings/voice/voice-microphone-test-wav'
export {
  createDictationMeterAnalyzerState,
  analyzeDictationAudioChunk,
  DICTATION_METER_WINDOW_MS,
} from 'orca-source/shared/speech/dictation/dictation-audio-meter'
export { watchDictationSilence } from 'orca-source/shared/speech/dictation/dictation-silence-stop'
export { createDictationTextPipeline } from 'orca-source/shared/speech/dictation/dictation-text-pipeline'
import { SPEECH_MODEL_CATALOG } from 'orca-source/main/speech/model-catalog'
import { speechModelQuality } from 'orca-source/shared/speech/models/speech-model-quality'
import { DICTATION_LANGUAGES } from 'orca-source/shared/speech/models/dictation-language'

export const comparisonLanguages = DICTATION_LANGUAGES
export function compareSpeechModel(id: string, language: string) {
  const model = SPEECH_MODEL_CATALOG.find((m) => m.id === id)
  if (!model) return
  return { streaming: model.streaming, quality: speechModelQuality(model, language) }
}
