// Each frame starts with fresh preferences and drops its input on reload.
function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(String(key), String(value))
    },
    removeItem: (key) => {
      items.delete(key)
    },
    clear: () => items.clear(),
  }
}

const query = new URLSearchParams(location.search)
const standalone = import.meta.env.VITE_PITTER_DEMO === '1'
export const demoFrame =
  query.get('demoFrame') === '1' &&
  window.parent !== window &&
  (standalone ? location.pathname === import.meta.env.BASE_URL + 'frame.html' : query.get('mock') === '1')
export const demoShell = !demoFrame && (standalone || query.get('demo') === '1')

if (demoFrame || demoShell) {
  if (standalone && window.top !== window && (!demoFrame || window.parent !== window.top || !window.frameElement)) {
    throw new Error('Open the Pitter demo in a new tab.')
  }
  for (const key of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, key, { configurable: true, value: memoryStorage() })
  }
  if (window.pitter || Reflect.get(window, 'krill')) throw new Error('Use a browser to open this demo.')
  if (demoFrame) {
    if (query.get('device') === '1') void import('./mobile-demo.css')
    if (query.get('scenario') === 'tour') {
      document.documentElement.classList.add('tour-focus')
      void import('./tour.css')
    }
    window.open = () => null
    const keepInDemo = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault()
    }
    document.addEventListener('click', keepInDemo, true)
    document.addEventListener('auxclick', keepInDemo, true)
  }
}
