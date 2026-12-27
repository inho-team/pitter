import { useEffect, useState } from 'react'
import { loadedLanguage, loadLanguage, type Lang, type Translate } from '../i18n/tables.js'

const empty: Translate = () => ''

/** Keep searching the current language even if the other dictionary is unavailable offline. */
export function useSearchTranslation(lang: Lang, query: string): Translate {
  const other = lang === 'ko' ? 'en' : 'ko'
  const searching = !!query.trim()
  const [loaded, setLoaded] = useState<Lang>()
  useEffect(() => {
    if (!searching || loaded === other || loadedLanguage(other)) return
    void loadLanguage(other).then(
      () => setLoaded(other),
      () => {},
    )
  }, [other, searching, loaded])
  return loadedLanguage(other) ?? empty
}
