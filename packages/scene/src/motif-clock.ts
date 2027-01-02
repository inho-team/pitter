// Installed before the first user script. One fresh document per sample also resets
// closures, canvas state and the timer queue when seeking backwards.
export const CLOCK = String.raw`
(() => {
  let now = 0, id = 0, seed = 1
  const timers = new Map(), frames = new Map()
  const NativeDate = Date
  window.Date = new Proxy(NativeDate, {
    apply: () => new NativeDate(now).toString(),
    construct: (ctor, args, receiver) => Reflect.construct(ctor, args.length ? args : [now], receiver),
    get: (ctor, key) => key === 'now' ? () => now : ctor[key]
  })
  Object.defineProperty(performance, 'now', {value: () => now})
  Object.defineProperty(performance, 'timeOrigin', {value: 0})
  Math.random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296
  window.requestAnimationFrame = fn => { frames.set(++id, fn); return id }
  window.cancelAnimationFrame = key => frames.delete(key)
  function schedule(repeat, fn, delay, args) {
    if (typeof fn !== 'function') throw new TypeError('Expected a callback')
    const ms = Math.max(1, Number(delay) || 0)
    timers.set(++id, {fn, args, at: now + ms, interval: repeat ? ms : 0})
    return id
  }
  window.setTimeout = (fn, delay, ...args) => schedule(false, fn, delay, args)
  window.setInterval = (fn, delay, ...args) => schedule(true, fn, delay, args)
  window.clearTimeout = window.clearInterval = key => timers.delete(key)
  function seek(t) {
    now = t
    for (const animation of document.getAnimations()) {
      animation.pause()
      animation.currentTime = t
    }
  }
  async function sample(target, props, meta) {
    let tick = 1, remaining = 100000
    while (true) {
      const frameTime = frames.size ? Math.min(target, tick * 1000 / 60) : target
      let next
      for (const entry of timers) {
        if (entry[1].at <= frameTime && (!next || entry[1].at < next[1].at)) next = entry
      }
      if (--remaining < 0) throw new Error('Too many scheduled callbacks')
      if (next) {
        const [key, task] = next
        if (!frames.size) tick = Math.floor(task.at * 60 / 1000) + 1
        seek(task.at)
        if (task.interval) task.at += task.interval
        else timers.delete(key)
        task.fn(...task.args)
        await Promise.resolve()
        continue
      }
      seek(frameTime)
      for (const [key, fn] of [...frames]) {
        if (frames.delete(key)) fn(now)
        await Promise.resolve()
      }
      if (now === target) break
      tick++
    }
    await window.__motifRender(target, props, meta)
    await document.fonts.ready
    seek(target)
  }
  window.addEventListener('load', () => {
    const {t, props, meta} = JSON.parse(document.getElementById('motif-input').textContent)
    sample(t, props, meta).then(
      () => parent.postMessage({type: 'motifReady'}, '*'),
      () => parent.postMessage({type: 'motifError'}, '*')
    )
  }, {once: true})
})()
`
