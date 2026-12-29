export type VisualTheme = { colorScheme: 'light' | 'dark'; tokens: Readonly<Record<string, string>> }
type Message = { kind: 'size'; height: number } | { kind: 'open-link'; url: string }
type Decision = { kind: 'apply'; height: number } | { kind: 'defer'; retryInMs: number } | { kind: 'ignore' }

export function newVisualChannel() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function readVisualMessage(data: unknown, channel: string): Message | null {
  if (
    !channel ||
    !data ||
    typeof data !== 'object' ||
    !('channel' in data) ||
    data.channel !== channel ||
    !('type' in data)
  )
    return null
  if (
    data.type === 'pitter-visual-size' &&
    'height' in data &&
    typeof data.height === 'number' &&
    Number.isFinite(data.height) &&
    data.height > 0
  )
    return { kind: 'size', height: data.height }
  if (data.type === 'pitter-visual-open-link' && 'url' in data && typeof data.url === 'string') {
    const url = data.url
    if (url.length <= 2000 && /^https?:\/\/[^\s\\]+$/i.test(url)) {
      try {
        if (new URL(url).hostname) return { kind: 'open-link', url }
      } catch {
        return null
      }
    }
  }
  return null
}

export function visualThemeMessage(theme: VisualTheme, channel: string) {
  const colorScheme = theme.colorScheme === 'dark' ? 'dark' : 'light'
  const declarations = Object.entries(theme.tokens)
    .filter(([key, value]) => /^--[\w-]+$/.test(key) && !/[<>{};]/.test(value))
    .map(([key, value]) => key + ':' + value)
  const css = ':root{color-scheme:' + colorScheme + ';' + declarations.join(';') + '}'
  return { type: 'pitter-visual-theme', channel, colorScheme, css }
}

const origins = [
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'esm.sh',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
]
  .map((host) => 'https://' + host)
  .join(' ')

export function buildVisualDocument({
  html,
  channel,
  theme,
  isolated,
}: {
  html: string
  channel: string
  theme: VisualTheme
  isolated: boolean
}) {
  const nonce = newVisualChannel()
  const sources = isolated ? 'data: blob:' : 'data: blob: ' + origins
  const policy = [
    "default-src 'none'",
    'script-src ' + (isolated ? "'nonce-" + nonce + "'" : "'unsafe-inline' " + sources),
    "style-src 'unsafe-inline' " + sources,
    'font-src ' + sources,
    'img-src ' + sources,
    ...[
      'connect-src',
      'frame-src',
      'child-src',
      'worker-src',
      'object-src',
      'media-src',
      'manifest-src',
      'form-action',
      'base-uri',
    ].map((rule) => rule + " 'none'"),
  ].join('; ')
  const initial = visualThemeMessage(theme, channel)
  const settings = JSON.stringify(initial).replaceAll('<', '\\u003c')
  // Install before any untrusted content. Only this script has the nonce for isolated documents.
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<style>body{margin:0;display:flow-root;color:var(--foreground);background:var(--background);font-family:var(--font-sans)}img,svg{max-width:100%}</style>
<style id="colors">${initial.css}</style>
<script nonce="${nonce}">
(()=>{
  const initial=${settings}
  const root=document.documentElement
  const style=document.getElementById('colors')
  function paint(value){
    root.classList.toggle('dark',value.colorScheme==='dark')
    root.classList.toggle('light',value.colorScheme==='light')
    style.textContent=value.css
  }
  paint(initial)
  addEventListener('message',event=>{
    const value=event.data
    if(event.source===parent && value?.type===initial.type && value.channel===initial.channel && typeof value.css==='string') paint(value)
  })
  const send=data=>parent.postMessage({...data,channel:initial.channel},'*')
  function link(event){
    const anchor=event.target.closest?.('a[href],area[href]')
    if(!anchor) return
    const url=anchor.getAttribute('href')
    if(url?.startsWith('#')) return
    event.preventDefault()
    if(event.isTrusted) send({type:'pitter-visual-open-link',url})
  }
  addEventListener('click',link,true)
  addEventListener('auxclick',link,true)
  addEventListener('DOMContentLoaded',()=>{
    const body=document.body
    const measure=()=>send({type:'pitter-visual-size',height:Math.max(body.scrollHeight,body.getBoundingClientRect().bottom,1)})
    new ResizeObserver(measure).observe(body)
    measure()
  })
})()
</script></head><body>${html}</body></html>`
}

export function createHeightGovernor() {
  let last = 0
  let growth = 0
  let start = -Infinity
  let reports = 0
  return {
    decide(px: number, now: number): Decision {
      if (!Number.isFinite(px)) return { kind: 'ignore' }
      const height = Math.min(4000, Math.max(80, Math.ceil(px)))
      if (height === last) return { kind: 'ignore' }
      if (now - start >= 1000 || now < start) {
        start = now
        reports = 0
      }
      if (reports >= 16) return { kind: 'defer', retryInMs: 1000 - (now - start) }
      growth = height > last && height - last <= 16 ? growth + 1 : 0
      if (growth > 10) return { kind: 'ignore' }
      reports++
      last = height
      return { kind: 'apply', height }
    },
  }
}
