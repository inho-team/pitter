import { policySections } from '../src/i18n/privacy'
import { translator } from '../src/i18n/text'

// Write a preview to stdout only. Publishing belongs to the website repository.
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
console.log(
  '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pitter Mobile · Privacy policy</title><main>',
)
console.log('<nav><a href="#ko" lang="ko">한국어</a> · <a href="#en" lang="en">English</a></nav>')
for (const lang of ['ko', 'en'] as const) {
  const t = translator(lang)
  console.log(`<article id="${lang}" lang="${lang}"><h1>Pitter Mobile · ${escape(t('privacy.title'))}</h1>`)
  for (const section of policySections) {
    console.log(`<h2>${escape(t(`privacy.${section}`))}</h2><p>${escape(t(`privacy.${section}Body`))}</p>`)
  }
  console.log('</article>')
}
console.log('</main></html>')
