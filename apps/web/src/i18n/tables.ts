import type { MessageKey } from './en.js'

export type Lang = 'en' | 'ko'
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

type Dictionary = Translate & { hasKey(key: string): key is MessageKey }
const dictionaries: Partial<Record<Lang, Dictionary>> = {}

export async function loadLanguage(lang: Lang) {
  if (dictionaries[lang]) return dictionaries[lang]
  const source = lang === 'ko' ? (await import('./ko.js')).ko : (await import('./en.js')).en
  const table = { ...source }
  if (import.meta.env.VITE_PITTER_DEMO === '1') {
    const ko = lang === 'ko'
    Object.assign(table, {
      'settings.account': ko ? 'Pitter 계정' : 'Pitter account',
      'settings.hostOptions': ko ? 'Pitter 기기 설정' : 'Pitter device settings',
      'settings.pinHint': ko
        ? '프로젝트를 오른쪽 클릭해 고정하면 하위 항목도 함께 표시돼요.'
        : 'Right-click a project to pin it with its children.',
      'settings.footer': 'Pitter ' + import.meta.env.VITE_DEMO_SHA?.slice(0, 9),
      ...(ko
        ? {
            'limit.reset': '다시 사용할 수 있는 시간은 {when}',
            'limit.unknown': '아직 정해지지 않았어요.',
            'limit.off': '계속하려면 직접 다시 시도해 주세요.',
          }
        : {}),
    })
  }
  const translate: Translate = (key, vars) =>
    table[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? `{${name}}`))
  return (dictionaries[lang] ??= Object.assign(translate, {
    hasKey: (key: string): key is MessageKey => Object.hasOwn(table, key),
  }))
}

export const loadedLanguage = (lang: Lang) => dictionaries[lang]

export function translator(lang: Lang) {
  const translate = loadedLanguage(lang)
  if (!translate) throw new Error(`Language not loaded: ${lang}`)
  return translate
}
