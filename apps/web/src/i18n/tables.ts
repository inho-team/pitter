import type { MessageKey } from './en.js'

export type Lang = 'en' | 'ko'
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

type Dictionary = Translate & { hasKey(key: string): key is MessageKey }
const dictionaries: Partial<Record<Lang, Dictionary>> = {}

export async function loadLanguage(lang: Lang) {
  if (dictionaries[lang]) return dictionaries[lang]
  const table = lang === 'ko' ? (await import('./ko.js')).ko : (await import('./en.js')).en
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
