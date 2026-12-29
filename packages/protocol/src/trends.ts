import * as z from 'zod'

// 125 country feeds observed on 2026-12-28 (#581). Recheck support before adding a country.
const supported =
  `AE:ar AL:sq AM:hy AO:pt AR:es AT:de AU:en AZ:az BA:bs BD:bn BE:nl BF:fr BG:bg BH:ar BJ:fr BO:es BR:pt BY:be CA:en CD:fr CH:de CI:fr CL:es CM:fr CO:es CR:es CU:es CY:el CZ:cs
DE:de DK:da DO:es DZ:ar EC:es EE:et EG:ar ES:es ET:am FI:fi FR:fr GB:en GE:ka GH:en GR:el GT:es HK:zh-HK HN:es HR:hr HT:ht HU:hu ID:id IE:en IL:he IN:hi IQ:ar IR:fa IT:it JM:en
JO:ar JP:ja KE:sw KG:ky KH:km KR:ko KW:ar KZ:kk LB:ar LK:si LT:lt LV:lv LY:ar MA:ar MD:ro MK:mk ML:fr MM:my MX:es MY:ms MZ:pt NG:en NI:es NL:nl NO:no NP:ne NZ:en OM:ar PA:es
PE:es PH:fil PK:ur PL:pl PR:es PS:ar PT:pt PY:es QA:ar RO:ro RS:sr RU:ru SA:ar SE:sv SG:en SI:sl SK:sk SN:fr SV:es SY:ar TH:th TM:tk TN:ar TR:tr TT:en TW:zh-TW TZ:sw UA:uk UG:en
US:en UY:es UZ:uz VE:es VN:vi YE:ar ZA:en ZM:en ZW:en`.split(/\s+/)

const codes = new Set(supported.map((row) => row.slice(0, 2)))
export function trendCatalog() {
  const en = new Intl.DisplayNames(['en'], { type: 'region' })
  const ko = new Intl.DisplayNames(['ko'], { type: 'region' })
  return supported.map((row) => {
    const code = row.slice(0, 2)
    return { code, language: row.slice(3), nameEn: en.of(code)!, nameKo: ko.of(code)! }
  })
}

export const TrendCode = z
  .string()
  .regex(/^[A-Za-z]{2}$/)
  .toUpperCase()
  .refine((code) => codes.has(code))
const keywords = z.array(z.string().trim().min(1).max(64)).max(30)
const filters = { includeKeywords: keywords, excludeKeywords: keywords }
const interval = z.int().min(30).max(60)
export const TrendsChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('bulk'), codes: z.array(TrendCode).min(1).max(10), enabled: z.boolean() }),
  z.strictObject({ op: z.literal('toggle'), code: TrendCode, enabled: z.boolean() }),
  z.strictObject({ op: z.literal('filters'), code: TrendCode, ...filters }),
  z.strictObject({ op: z.literal('interval'), minutes: interval }),
  z.strictObject({ op: z.literal('refresh'), code: TrendCode }),
])
export type TrendsChange = z.infer<typeof TrendsChange>
const time = z.number().nullable()
const status = {
  enabled: z.boolean(),
  fetchedAt: time,
  lastAttemptAt: time,
  nextAttemptAt: time,
  error: z.enum(['unsupported', 'limited', 'unavailable']).nullable(),
  ...filters,
}
export const TrendsState = z.object({
  enabled: z.boolean(),
  intervalMinutes: interval,
  countries: z.array(
    z.object({
      code: TrendCode,
      nameKo: z.string(),
      nameEn: z.string(),
      language: z.string(),
      ...status,
      stale: z.boolean(),
      excluded: z.int(),
    }),
  ),
})
export type TrendsState = z.infer<typeof TrendsState>
export type TrendCountry = TrendsState['countries'][number]
const news = z.object({ title: z.string().max(300), source: z.string().max(100), url: z.httpUrl().max(2048) })
export const TrendItem = z.object({
  title: z.string().min(1).max(200),
  traffic: z.string().max(30),
  publishedAt: z.iso.datetime(),
  news: z.array(news).max(3),
})
export type TrendItem = z.infer<typeof TrendItem>
export const TrendsSettings = z.object({
  intervalMinutes: interval,
  countries: z.record(
    TrendCode,
    z.object({
      ...status,
      failures: z.int().nonnegative(),
      items: z.array(TrendItem).max(10),
    }),
  ),
})
export type TrendsSettings = z.infer<typeof TrendsSettings>
export const TrendQuery = z.strictObject({
  geo: TrendCode.optional(),
  purpose: z.enum(['video', 'market']).default('video'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
})
export type TrendQuery = z.infer<typeof TrendQuery>
export const TrendResults = z.object({
  purpose: z.enum(['video', 'market']),
  boundary: z.string(),
  caption: z.string(),
  items: z.array(
    TrendItem.extend({
      countries: z.array(TrendCode),
      languages: z.array(z.string()),
      tags: z.array(z.enum(['video', 'market'])),
      stale: z.boolean(),
      fetchedAt: time,
    }),
  ),
})
export type TrendResults = z.infer<typeof TrendResults>
