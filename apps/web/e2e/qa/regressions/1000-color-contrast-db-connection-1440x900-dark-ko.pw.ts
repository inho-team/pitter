import { expect, test } from '@playwright/test'
import { checkAccessibility } from '@pitter/qa-engine'
import { openView } from '../open-view.js'

// https://github.com/inho-team/pitter/issues/1000
// Found at: .ui-dialog-title
// Expected: Elements must meet minimum color contrast ratio thresholds
// Actual: Fix any of the following:
//   Element has insufficient color contrast of 1.12 (foreground color: #20191a, background color: #1f2533, font size: 13.5pt (18px), font weight: bold). Expected contrast ratio of 4.5:1
test('#1000: color-contrast in db-connection-1440x900-dark-ko', async ({ page }) => {
  const { frame } = await openView(page, {
    query: { demo: '1', scenario: 'questions', viewport: 'desktop', lang: 'ko', theme: 'dark', skin: 'pitter' },
    size: { width: 1440, height: 900 },
    ready: 'loc=css:.status-tool [aria-label^="에이전트 업데이트"]',
    steps: [
      { do: 'click', target: 'loc=role:button[name=설정]' },
      { do: 'click', target: 'loc=role:button[name=일반]' },
      { do: 'click', target: 'loc=role:checkbox[name=데이터베이스]' },
      { do: 'press', keys: 'Escape' },
      { do: 'click', target: 'loc=role:button[name=데이터베이스]' },
      { do: 'click', target: 'loc=css:.cn-heading .cn-icon' },
      { do: 'waitForSelector', target: 'loc=role:dialog[name=DB 연결 추가]' },
    ],
  })
  const found = await checkAccessibility(frame)
  expect(found.filter(({ rule }) => rule === 'color-contrast')).toEqual([])
})
