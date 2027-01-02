import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { E2E_PORT } from './real-env.js'

const origin = 'http://127.0.0.1:' + (process.env.PITTER_E2E_PORT ? E2E_PORT + 2 : 5174)
const modulePath = '/@fs/' + resolve('../../packages/scene/src/motif.ts').replaceAll('\\', '/')
const fixture = `<style>body{margin:0}svg,canvas{display:block}div{background:red;width:8px;height:8px;animation:move 1s linear forwards}@keyframes move{to{transform:translateX(100px)}}</style>
<div></div><svg width="120" height="8"><rect width="8" height="8" fill="green"/></svg><canvas width="120" height="8"></canvas>
<script>
let n=0, loaded=false, frame
setInterval(()=>n++,100)
setTimeout(()=>loaded=true,200)
requestAnimationFrame(function draw(t){frame=t; requestAnimationFrame(draw)})
window.__motifRender=(t,props,meta)=>{
 if (!loaded || n!==t/100 || frame!==t || Date.now()!==t || new Date().getTime()!==t || performance.now()!==t)throw Error()
 document.querySelector('rect').setAttribute('x',String(n*props.step))
 const ctx=document.querySelector('canvas').getContext('2d')
 ctx.fillStyle=meta.color
 ctx.fillRect(frame/10,0,8,8)
}
</script>`

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/motif-test')
      return route.fulfill({
        contentType: 'text/html',
        body: '<style>iframe{border:0;width:120px;height:24px}</style>',
      })
    return route.continue()
  })
  await page.goto(origin + '/motif-test')
  await page.evaluate(async (path) => {
    const module = await import(path)
    Object.assign(window, { motif: module })
  }, modulePath)
  await page.context().setOffline(true)
})

type Host = Window & { motif: typeof import('@pitter/scene') }

test('DOM, SVG and canvas match the reference at 500 ms after a backward seek', async ({ page }) => {
  const sample = async (t: number) => {
    await page.evaluate(
      async ({ html, t }) => {
        const previous = (window as Window & { previous?: () => void }).previous
        previous?.()
        const { renderMotif } = (window as unknown as Host).motif
        const view = renderMotif(document.body, html, { t, props: { step: 10 }, meta: { color: 'blue' } })
        Object.assign(window, { previous: view.dispose })
        await view.ready
      },
      { html: fixture, t },
    )
    return createHash('sha256')
      .update(await page.locator('iframe').screenshot())
      .digest('hex')
  }
  const initial = await sample(500)
  expect(await sample(800)).not.toBe(initial)
  expect(await sample(500)).toBe(initial)
  await page.evaluate(() => {
    const frame = document.querySelector('iframe')!
    frame.srcdoc =
      '<style>body{margin:0}div{margin-left:50px;width:8px;height:8px}</style><div style="background:red"></div><div style="background:green"></div><div style="background:blue"></div>'
  })
  await page.frameLocator('iframe').locator('div').last().waitFor()
  expect(
    createHash('sha256')
      .update(await page.locator('iframe').screenshot())
      .digest('hex'),
  ).toBe(initial)
})

test('only the opaque parameter frame can commit declared values', async ({ page }) => {
  const values = await page.evaluate(async () => {
    const { mountMotifParameters } = (window as unknown as Host).motif
    const calls: unknown[] = []
    window.postMessage({ type: 'commit', props: { size: 9 } }, '*')
    await new Promise<void>((done) => {
      const panel = mountMotifParameters(
        document.body,
        `<script>
 onmessage=({data})=>{
   if(data.type!=='init'||data.props.size!==3)return
   try{localStorage.getItem('test');return}catch{}
   parent.postMessage({type:'commit',props:{size:'4'}},'*')
   parent.postMessage({type:'commit',props:{size:4,extra:true}},'*')
   parent.postMessage({type:'resize',height:123},'*')
 }
 </script>`,
        { size: 3 },
        {
          commit: (p) => calls.push(p),
          preview: (p) => calls.push(p),
          resize: (h) => {
            calls.push(h)
            panel.dispose()
            done()
          },
        },
      )
    })
    return calls
  })
  expect(values).toEqual([{ size: 4 }, 123])
})
