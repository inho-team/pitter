import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const styles = [
  'theme/tokens',
  'theme/form',
  'chrome/empty-state',
  'agent/start-examples',
  'chrome/channel-setup',
  'chrome/machine-tools',
  'chrome/rooms',
  'demo/mobile-demo',
  'mail/mail',
  'mobile/entry-page',
  'mobile/mobile-settings',
  'mobile/phone-actions',
  'work/work',
]
  .map((file) => readFileSync(`src/${file}.css`, 'utf8').replace(/^@import.*$/gm, ''))
  .join('\n')
const text = '<span data-text></span>'
// The same elements as the components that use each style.
const places = {
  form: `<div class="ui-form"><div>${text}</div></div>`,
  hint: `<p class="ui-hint">${text}</p>`,
  'start examples': `<div class="start-examples"><p>${text}</p></div>`,
  'empty page': `<div class="empty-state" data-layout="page"><strong>${text}</strong></div>`,
  'empty mail': `<div class="mail-blank"><p>${text}</p></div>`,
  'empty room': `<div class="room-start"><button>New</button><span>${text}</span></div>`,
  'tidy card': `<div class="tidy-card"><p>${text}</p><div style="display:flex;justify-content:flex-end;gap:8px"><button class="status-act">나중에 하기</button><button class="status-act">목록 보기</button></div></div>`,
  work: `<div class="work-pane"><p>${text}</p></div>`,
  'phone settings': `<div class="phone-page"><p>${text}</p></div>`,
  'phone heading': `<div class="phone-heading"><span class="phone-caption">${text}</span></div>`,
  'phone entry': `<div class="entry-page" data-offline><main><h1>${text}</h1></main></div>`,
}

for (const width of [1440, 390])
  for (const [name, html] of Object.entries(places))
    test(`${name} keeps Korean words whole and never overflows at width ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.setContent(`<!doctype html><body class="kr"><div style="width:min(100%,600px)">${html}</div></body>`)
      await page.addStyleTag({ content: styles })
      const fill = (value: string) =>
        page.locator('[data-text]').evaluate((el, text) => {
          el.textContent = text
          const range = document.createRange()
          range.selectNodeContents(el)
          const lines = new Set([...range.getClientRects()].map((r) => r.top)).size
          const split = [...text.matchAll(/\S+/g)].filter((word) => {
            range.setStart(el.firstChild!, word.index)
            range.setEnd(el.firstChild!, word.index + word[0].length)
            return new Set([...range.getClientRects()].map((r) => r.top)).size > 1
          }).length
          const limit = document.body.firstElementChild!.getBoundingClientRect().right
          const fits = [...document.querySelectorAll('body *')].every(
            (e) => e.getBoundingClientRect().right <= limit + 1,
          )
          const buttons = [...document.querySelectorAll('button')].every((e) => e.scrollWidth <= e.clientWidth)
          return { lines, split, fits, buttons }
        }, value)
      const words = await fill('연결된 컴퓨터에서 진행하는 작업을 확인하고 필요한 답변을 보냅니다 '.repeat(4).trim())
      expect(words).toEqual({ lines: expect.any(Number), split: 0, fits: true, buttons: true })
      expect(words.lines).toBeGreaterThan(1)
      const long = await fill(`/srv/${'quarterlyreports'.repeat(10)}.txt`)
      expect(long).toEqual({ lines: expect.any(Number), split: 1, fits: true, buttons: true })
    })

test('a wrapped description in the channel roster has room between its lines', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.setContent(
    `<!doctype html><body class="kr"><div class="channel-roster"><label class="ui-row"><span>Bot<small>${'저장소 검토 '.repeat(20)}</small></span></label></div></body>`,
  )
  await page.addStyleTag({ content: styles })
  const ratio = await page.locator('small').evaluate((el) => {
    const style = getComputedStyle(el)
    return parseFloat(style.lineHeight) / parseFloat(style.fontSize)
  })
  expect(ratio).toBeGreaterThanOrEqual(1.3)
})

test('Hangul emphasis is upright and marked without a bold weight, and Latin emphasis stays italic', async ({
  page,
}) => {
  await page.setContent(
    '<!doctype html><body class="kr"><p class="md"><em data-hangul="true">강조</em> <em>stress</em></p><p><span class="md-edit-em" data-hangul="true">강조</span> <span class="md-edit-em">stress</span></p></body>',
  )
  await page.addStyleTag({ content: styles })
  const look = await page.locator('p > *').evaluateAll((all) =>
    all.map((el) => {
      const { fontStyle, fontWeight, textDecorationLine } = getComputedStyle(el)
      return [fontStyle, fontWeight, textDecorationLine]
    }),
  )
  const hangul = ['normal', '400', 'underline']
  const latin = ['italic', '400', 'none']
  expect(look).toEqual([hangul, latin, hangul, latin])
})
