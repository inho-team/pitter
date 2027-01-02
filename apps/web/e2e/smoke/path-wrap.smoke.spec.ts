import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const styles = [
  'theme/tokens',
  'theme/form',
  'theme/dialog',
  'agent/link-menu',
  'connections/connections',
  'files/files',
  'mail/mail',
]
  .map((file) => readFileSync(`src/${file}.css`, 'utf8').replace(/^@import.*$/gm, ''))
  .join('\n')
const dialog = (body: string) =>
  `<div class="ui-backdrop"><div class="ui-dialog ui-frame" style="max-width:520px"><div class="ui-dialog-body">${body}</div></div></div>`
// The same elements as LinkMenu, ConnectionAsks, files/dialogs and mail/LinkDialog.
const places = {
  'link menu': '<div class="link-action-menu"><div><span class="mono" data-text></span><button>C</button></div></div>',
  'server key': dialog(
    '<div class="cn-key"><span class="cn-label">Key</span><code class="mono" data-text></code></div>',
  ),
  'files to delete': dialog('<ul class="rf-paths mono"><li data-text></li></ul>'),
  'name conflicts': dialog(
    '<ul class="rf-conflicts"><li><span class="mono" data-text></span><select><option>Keep both</option></select></li></ul>',
  ),
  'mail link': dialog('<div class="ui-form mail-link"><code class="mono" data-text></code></div>'),
}
const words =
  '/srv/Shared Documents/Quarterly Reports/summary of regional results for the northern branch offices/' +
  'final review copy with comments from everyone/second-draft-after-the-meeting/list of open questions.txt'
const unbroken = {
  path: `/srv/${'quarterlyreports/'.repeat(8)}summary.txt`,
  fingerprint: `SHA256:${'Ab3dE6gH1jK4'.repeat(8)}`,
  url: `https://example.com/${'abcdef0123456789'.repeat(8)}`,
}

for (const width of [1440, 390])
  for (const [name, html] of Object.entries(places))
    test(`${name} wraps between words and never overflows at width ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.setContent(`<body class="kr">${html}</body>`)
      await page.addStyleTag({ content: styles })
      const lines = (text: string) =>
        page.locator('[data-text]').evaluate((el, value) => {
          el.textContent = value
          const range = document.createRange()
          const found: string[] = []
          let top: number | undefined
          for (let i = 0; i < value.length; i++) {
            range.setStart(el.firstChild!, i)
            range.setEnd(el.firstChild!, i + 1)
            const rect = range.getBoundingClientRect()
            // A space that hangs at the end of a line has no box of its own.
            if (rect.width && rect.top !== top) {
              top = rect.top
              found.push('')
            }
            found[found.length - 1] = (found.at(-1) ?? '') + value[i]
          }
          const box = el.getBoundingClientRect()
          const fits = el.scrollWidth <= el.clientWidth + 1 && box.left >= 0 && box.right <= innerWidth
          return { found, fits }
        }, text)

      const wrapped = await lines(words)
      expect(wrapped.fits).toBe(true)
      expect(wrapped.found.length).toBeGreaterThan(2)
      // Each line but the last ends at a space or a hyphen, or the next one starts with the space.
      const cut = wrapped.found.slice(1).filter((line, i) => !/[ -]$/.test(wrapped.found[i]!) && !line.startsWith(' '))
      expect(cut).toEqual([])
      for (const text of Object.values(unbroken)) {
        const long = await lines(text)
        expect(long.fits).toBe(true)
        expect(long.found.length).toBeGreaterThan(1)
      }
    })
