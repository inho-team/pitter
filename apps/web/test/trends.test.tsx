import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { trendCatalog, type TrendsChange, type TrendsState, type TrendResults } from '@pitter/protocol'
import { I18nProvider, loadLanguage } from '../src/i18n/index.js'
import { TrendsPanel } from '../src/settings/TrendsPanel.js'

test.each(['ko', 'en'] as const)('search and toggle a country, preview safe text and stop in %s', async (lang) => {
  const t = await loadLanguage(lang)
  let enabled = false
  const state = vi.fn(async (change?: TrendsChange): Promise<TrendsState> => {
    if (change?.op === 'toggle') enabled = change.enabled
    return {
      enabled,
      intervalMinutes: 45,
      countries: trendCatalog().map((row) => ({
        ...row,
        enabled: enabled && row.code === 'KR',
        fetchedAt: null,
        lastAttemptAt: null,
        nextAttemptAt: null,
        stale: false,
        error: null,
        excluded: 0,
        includeKeywords: [],
        excludeKeywords: [],
      })),
    }
  })
  const items = vi.fn(async (purpose: TrendResults['purpose']): Promise<TrendResults> => ({
    purpose,
    caption: '',
    boundary: '',
    items: [
      {
        title: '<script>Example</script>',
        countries: ['KR'],
        languages: ['ko'],
        traffic: '1000+',
        publishedAt: new Date(0).toISOString(),
        fetchedAt: 1,
        stale: false,
        tags: ['video'],
        news: [],
      },
    ],
  }))
  const { container } = render(
    <I18nProvider lang={lang}>
      <TrendsPanel client={{ state, items }} />
    </I18nProvider>,
  )
  await screen.findByText(t('settings.trendEmpty'))
  expect(items).not.toHaveBeenCalled()
  const kr = trendCatalog().find((row) => row.code === 'KR')!
  fireEvent.change(screen.getByLabelText(t('settings.trendFind')), {
    target: { value: lang === 'ko' ? kr.nameEn : kr.nameKo },
  })
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(screen.getByRole('checkbox'))
  await screen.findByText('<script>Example</script>')
  expect(container.querySelector('script')).toBeNull()
  fireEvent.click(screen.getByText(t('settings.trendMarket')))
  await screen.findByText(t('settings.trendWarning'))
  fireEvent.click(screen.getByRole('checkbox'))
  await waitFor(() => expect(screen.getByText(t('settings.trendEmpty'))).toBeTruthy())
  expect(state).toHaveBeenCalledWith({ op: 'toggle', code: 'KR', enabled: false })
})
