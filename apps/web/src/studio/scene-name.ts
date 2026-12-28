import { useI18n } from '../i18n/index.js'

const kinds = [
  'map',
  'board',
  'chart',
  'footage',
  'image',
  'photo',
  'document',
  'card',
  'flow',
  'panels',
  'model3d',
  'cinematic',
  'title',
] as const

export function useSceneName() {
  const { t } = useI18n()
  return (kind?: string) => t(`studio.scene.${kinds.find((k) => k === kind) ?? 'unknown'}`)
}
