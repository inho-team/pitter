import { isSkin, SKIN_NAMES, SKINS } from '@pitter/protocol'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Monitor,
  Moon,
  Smartphone,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { scenarios } from './scenarios.js'
import { ko } from '../i18n/demo.ko.js'
import '../theme/tokens.css'
import './demo-shell.css'

const en: typeof ko = {
  demo: 'Pitter demo',
  guest: 'Try sample data. No sign-in needed.',
  progress: 'Tour progress',
  opening: 'Opening chat…',
  opened: 'Open chat',
  decide: 'Approve or skip the draft',
  bots: [
    'I’m Seoha. I write video captions and release notes.',
    'I’m Taeo. I package apps for installation.',
    'I’m Harin. I check that new features work.',
    'I’m Minjae. I find and fix server problems.',
    'I’m Doyun. I help you install apps on Windows.',
    'I’m Jian. I make instructions easier to follow.',
  ],
  team: 'Meet the other bots',
  intro: 'Chat with AI in Pitter to get help with software and video projects.',
  complete: 'Your video caption is saved as a draft.',
  skipped: 'You skipped saving the draft.',
  more: 'Show developer view',
  focus: 'Show chat only',
  questions: 'Next, answer questions',
  sample: 'You’re exploring sample data.',
  choose: 'Choose a scenario',
  search: 'Search scenarios',
  empty: 'No scenarios found. Try another search.',
  close: 'Close',
  prev: 'Previous scenario',
  next: 'Next scenario',
  desktop: 'Desktop',
  mobile: 'Mobile web',
  mobileView: 'Showing this scenario on a phone.',
  desktopView: 'Showing this scenario on a computer.',
  light: 'Switch to light mode',
  dark: 'Switch to dark mode',
  skin: 'Skin',
  lang: 'Language',
  korean: ko.korean,
  collapse: 'Collapse controls',
  expand: 'Expand controls',
  copy: 'Copy scenario URL',
  copied: 'Link copied.',
  manual: 'Couldn’t copy the link. Copy it below.',
  build: 'Build',
  local: 'Local preview',
}

type Scenario = (typeof scenarios)[number]
type View = {
  item: Scenario
  lang: 'ko' | 'en'
  theme: 'light' | 'dark'
  viewport: 'desktop' | 'mobile'
  skin: (typeof SKINS)[number]
}

function readView(): View {
  const p = new URLSearchParams(location.search)
  const item = scenarios.find((s) => s.key === p.get('scenario')) ?? scenarios[0]!
  const skin = p.get('skin')
  const viewport = p.get('viewport')
  const lang = p.get('lang')
  return {
    item,
    skin: isSkin(skin) ? skin : 'navy',
    viewport:
      viewport === 'mobile' || viewport === 'desktop' ? viewport : window.innerWidth <= 700 ? 'mobile' : item.viewport,
    theme: p.get('theme') === 'light' ? 'light' : 'dark',
    lang: lang === 'ko' || lang === 'en' ? lang : navigator.language.startsWith('ko') ? 'ko' : 'en',
  }
}

function shareUrl({ item, viewport, lang, theme, skin }: View) {
  const url = new URL(import.meta.env.BASE_URL, location.origin)
  url.search = new URLSearchParams({ demo: '1', scenario: item.key, viewport, lang, theme, skin }).toString()
  return url.href
}

function frameUrl({ item, viewport, lang, theme, skin }: View) {
  const query = new URLSearchParams(item.query)
  query.delete('demo')
  query.delete('device')
  query.delete('restore')
  if (viewport === 'mobile') query.set('device', '1')
  for (const [key, value] of Object.entries({ mock: '1', demoFrame: '1', scenario: item.key, lang, theme, skin })) {
    query.set(key, value)
  }
  const path = import.meta.env.BASE_URL + (import.meta.env.VITE_PITTER_DEMO === '1' ? 'frame.html' : '')
  return path + '?' + query.toString()
}

type TourStep = 'opening' | 'deciding' | 'saved' | 'skipped'

function TourGuide({ t, step }: { t: typeof ko; step: TourStep }) {
  const ready = step !== 'opening'
  const done = step === 'saved' || step === 'skipped'
  return (
    <div className="tour-guide">
      <strong>{t.intro}</strong>
      <details>
        <summary>
          {t.bots[0]} <span>{t.team}</span>
        </summary>
        {t.bots.slice(1).map((intro) => (
          <p key={intro}>{intro}</p>
        ))}
      </details>
      <div role="status" aria-label={t.progress} aria-atomic="true">
        {done ? 2 : ready ? 1 : 0} / 2
        <ol>
          <li>
            {ready && <Check aria-hidden />}
            {ready ? t.opened : t.opening}
          </li>
          <li>
            {done && <Check aria-hidden />}
            {done ? (step === 'saved' ? t.complete : t.skipped) : t.decide}
          </li>
        </ol>
      </div>
    </div>
  )
}

function Preview({ view, next }: { view: View; next: () => void }) {
  const tour = view.item.key === 'tour'
  const t = view.lang === 'ko' ? ko : en
  const frame = useRef<HTMLIFrameElement>(null)
  const [step, setStep] = useState<TourStep>('opening')
  const [expanded, setExpanded] = useState(false)
  function changeView() {
    frame.current?.contentDocument?.documentElement.classList.toggle('tour-focus', expanded)
    setExpanded(!expanded)
  }
  const stage = useRef<HTMLDivElement>(null)
  const [width, height] = view.viewport === 'mobile' ? ([390, 844] as const) : ([1440, 900] as const)
  const src = frameUrl(view)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const node = stage.current!
    if (typeof ResizeObserver === 'undefined') return
    const resize = () =>
      setScale(
        view.viewport === 'mobile' && window.innerWidth <= 700
          ? 1
          : Math.min(1, node.clientWidth / width, node.clientHeight / height),
      )
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    resize()
    return () => observer.disconnect()
  }, [width, height, view.viewport])
  return (
    <>
      {tour && (
        <div className="demo-caption demo-tour">
          <TourGuide t={t} step={step} />
          <button className="tour-switch" aria-pressed={expanded} onClick={changeView}>
            {expanded ? t.focus : t.more}
          </button>
          {(step === 'saved' || step === 'skipped') && (
            <button className="tour-next" onClick={next}>
              {t.questions} →
            </button>
          )}
        </div>
      )}
      <div className="demo-stage" ref={stage}>
        <iframe
          data-viewport={view.viewport}
          ref={frame}
          onLoad={({ currentTarget }) => {
            if (!tour) return
            setStep('deciding')
            setExpanded(false)
            currentTarget.contentWindow?.addEventListener('demo-decision', (e) =>
              setStep((e as CustomEvent<boolean>).detail ? 'saved' : 'skipped'),
            )
          }}
          key={src}
          data-testid="demo-frame"
          title={view.item.title[view.lang]}
          src={src}
          width={width}
          height={height}
          style={{ transform: 'translate(-50%, -50%) scale(' + scale + ')' }}
        />
      </div>
    </>
  )
}

function Picker({ view, choose }: { view: View; choose: (s: Scenario) => void }) {
  const { lang, item } = view
  const t = lang === 'ko' ? ko : en
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = scenarios.filter((s) =>
    [s.title[lang], s.description[lang], s.group[lang], s.key].some((v) => v.toLowerCase().includes(query)),
  )
  const groups = [...new Set(matches.map((s) => s.group[lang]))]
  return (
    <>
      <button
        className="demo-picker"
        data-testid="demo-picker"
        aria-haspopup="dialog"
        aria-label={t.choose + ' · ' + item.title[lang]}
        onClick={() => {
          dialog.current?.showModal()
          input.current?.focus()
        }}
      >
        <span>{item.title[lang]}</span>
        <ChevronDown />
      </button>
      <dialog className="demo-dialog" ref={dialog} aria-label={t.choose} onClose={() => setSearch('')}>
        <div className="demo-dialog-head">
          <strong>{t.choose}</strong>
          <button aria-label={t.close} onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <input
          ref={input}
          type="search"
          data-testid="demo-search"
          placeholder={t.search}
          aria-label={t.search}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="demo-results">
          {!matches.length && <p role="status">{t.empty}</p>}
          {groups.map((group) => (
            <section key={group} aria-label={group}>
              <h2>{group}</h2>
              {matches
                .filter((s) => s.group[lang] === group)
                .map((s) => (
                  <button
                    key={s.key}
                    data-scenario-key={s.key}
                    aria-current={s === item ? 'true' : undefined}
                    onClick={() => {
                      dialog.current?.close()
                      choose(s)
                    }}
                  >
                    <span>
                      {s.title[lang]}
                      <small>{s.description[lang]}</small>
                    </span>
                    {s === item && <Check />}
                  </button>
                ))}
            </section>
          ))}
        </div>
      </dialog>
    </>
  )
}

function Share({ view }: { view: View }) {
  const t = view.lang === 'ko' ? ko : en
  const [result, setResult] = useState<'copied' | 'manual'>()
  const url = shareUrl(view)
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setResult('copied')
    } catch {
      setResult('manual')
    }
  }
  useEffect(() => {
    if (result !== 'copied') return
    const id = window.setTimeout(() => setResult(undefined), 2500)
    return () => window.clearTimeout(id)
  }, [result])
  return (
    <div className="demo-share">
      <button data-testid="demo-copy" title={t.copy} aria-label={t.copy} onClick={() => void copy()}>
        {result === 'copied' ? <Check /> : <Copy />}
      </button>
      <div role="status">{result && t[result]}</div>
      {result === 'manual' && <input readOnly aria-label={t.copy} value={url} onFocus={(e) => e.target.select()} />}
    </div>
  )
}

function Display({ view, update }: { view: View; update: (patch: Partial<View>) => void }) {
  const { lang, theme, skin, viewport } = view
  const t = lang === 'ko' ? ko : en
  const target = theme === 'dark' ? 'light' : 'dark'
  return (
    <div className="demo-display">
      <div className="demo-devices">
        {(['desktop', 'mobile'] as const).map((mode) => (
          <button
            key={mode}
            data-testid={'demo-' + mode}
            aria-pressed={viewport === mode}
            onClick={() => update({ viewport: mode })}
          >
            {mode === 'desktop' ? <Monitor /> : <Smartphone />}
            {t[mode]}
          </button>
        ))}
      </div>
      <button
        data-testid="demo-theme"
        title={t[target]}
        aria-label={t[target]}
        onClick={() => update({ theme: target })}
      >
        {target === 'light' ? <Sun /> : <Moon />}
      </button>
      <select
        data-testid="demo-skin"
        aria-label={t.skin}
        value={skin}
        onChange={(e) => {
          if (isSkin(e.target.value)) update({ skin: e.target.value })
        }}
      >
        {SKINS.map((id) => (
          <option key={id} value={id}>
            {SKIN_NAMES[id][lang]}
          </option>
        ))}
      </select>
      <select
        data-testid="demo-lang"
        aria-label={t.lang}
        value={lang}
        onChange={(e) => update({ lang: e.target.value === 'ko' ? 'ko' : 'en' })}
      >
        <option lang="ko" value="ko">
          {ko.korean}
        </option>
        <option lang="en" value="en">
          English
        </option>
      </select>
    </div>
  )
}

export function DemoShell() {
  const [view, setView] = useState(readView)
  const [collapsed, setCollapsed] = useState(() => window.innerWidth <= 700)
  const { item, lang, theme, skin } = view
  const t = lang === 'ko' ? ko : en
  const index = scenarios.indexOf(item)
  const toggle = collapsed ? t.expand : t.collapse
  const sha = import.meta.env.VITE_DEMO_SHA
  const built = import.meta.env.VITE_DEMO_BUILT_AT
  useEffect(() => {
    const restore = () => setView(readView())
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.classList.toggle('light', theme === 'light')
    root.dataset.skin = skin
    history.replaceState(history.state, '', shareUrl(view))
  }, [view, lang, skin, theme])
  function update(patch: Partial<View>) {
    const next = { ...view, ...patch }
    const url = shareUrl(next)
    if (url !== location.href) history.pushState(null, '', url)
    setView(next)
  }
  const choose = (s: Scenario) => update({ item: s, viewport: window.innerWidth <= 700 ? view.viewport : s.viewport })
  const move = (step: number) => choose(scenarios[(index + step + scenarios.length) % scenarios.length]!)
  return (
    <main className="demo-shell" data-testid="demo-shell" data-scenario={item.key} lang={lang}>
      <header className="demo-bar">
        <div className="demo-brand">
          <strong>{t.demo}</strong>
          <small>{item.key === 'tour' ? t.guest : t.sample}</small>
        </div>
        <div id="demo-controls" hidden={collapsed}>
          <div className="demo-browser">
            <button data-testid="demo-prev" aria-label={t.prev} title={t.prev} onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <Picker view={view} choose={choose} />
            <button data-testid="demo-next" aria-label={t.next} title={t.next} onClick={() => move(1)}>
              <ChevronRight />
            </button>
            <Share key={shareUrl(view)} view={view} />
          </div>
          <Display view={view} update={update} />
        </div>
        <button
          className="demo-collapse"
          data-testid="demo-collapse"
          aria-expanded={!collapsed}
          aria-controls="demo-controls"
          aria-label={toggle}
          title={toggle}
          onClick={() => setCollapsed(!collapsed)}
        >
          <span>{toggle}</span>
          {collapsed ? <ChevronDown /> : <ChevronUp />}
        </button>
      </header>
      {item.key !== 'tour' && (
        <div className="demo-caption" aria-live="polite" aria-atomic="true">
          <strong>
            {index + 1} / {scenarios.length} · {item.group[lang]}
          </strong>
          <span>{collapsed ? item.title[lang] : item.description[lang]}</span>
        </div>
      )}
      {/* The tour continues on the screen size the guest is already looking at. */}
      <Preview
        key={frameUrl(view)}
        view={view}
        next={() => update({ item: scenarios.find((s) => s.key === 'questions')! })}
      />
      <footer className="demo-meta">
        <span aria-live="polite">{view.viewport === 'mobile' ? t.mobileView : t.desktopView}</span>
        <span>
          {sha ? t.build + ' ' + sha.slice(0, 9) : t.local}{' '}
          {built && <time dateTime={built}>{built.slice(0, 16).replace('T', ' ')} UTC</time>}
        </span>
      </footer>
    </main>
  )
}
