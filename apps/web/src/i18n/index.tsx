import { I18nProvider as FieldLocale } from 'react-aria-components/I18nProvider'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { translator, type Lang } from './tables.js'
import { showServerTextIn } from './server-text.js'

export { translator, loadLanguage, type Lang, type Translate } from './tables.js'
export { reviewReply, serverText, videoText } from './server-text.js'

export function pickDefaultLanguage(osLanguage: string | undefined): Lang {
  return osLanguage?.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

const I18nContext = createContext<{ lang: Lang; t: ReturnType<typeof translator> } | null>(null)

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => {
    // Before the children draw, so that their first text is already in this language.
    showServerTextIn(lang)
    return { lang, t: translator(lang) }
  }, [lang])
  return (
    <I18nContext.Provider value={value}>
      {/* Calendars and date fields use the same language. */}
      <FieldLocale locale={lang === 'ko' ? 'ko-KR' : 'en-US'}>{children}</FieldLocale>
    </I18nContext.Provider>
  )
}

export const useI18n = () => useContext(I18nContext) ?? { lang: 'en' as const, t: translator('en') }
