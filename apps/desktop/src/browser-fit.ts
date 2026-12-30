// Pitter width fitting. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
export const FIT_WORLD = 902
export const fitWidthScript = (on: boolean) => `(() => {
  globalThis.pitterResetWidth?.()
  if (!${on} || !document.body) return
  const body = document.body
  let pending, original, applied
  const undo = () => {
    if (applied && body.style.zoom === applied) {
      body.style.setProperty('zoom',original.value,original.priority)
    }
    applied = null
  }
  function measure(){
    pending = null
    undo()
    const viewport = document.documentElement.clientWidth
    const width = document.scrollingElement?.scrollWidth
    if (!viewport || !width || width <= viewport + 1) return
    const zoom = parseFloat(getComputedStyle(body).zoom) || 1
    original = {value:body.style.zoom, priority:body.style.getPropertyPriority('zoom')}
    body.style.setProperty('zoom', String(zoom * viewport / width), 'important')
    applied = body.style.zoom
  }
  const queue = () => {pending ??= requestAnimationFrame(measure)}
  const observer = new MutationObserver(queue)
  observer.observe(body,{childList:true, characterData:true, subtree:true})
  addEventListener('load',queue,true)
  addEventListener('resize',queue)
  globalThis.pitterResetWidth = () => {
    observer.disconnect()
    removeEventListener('load',queue,true)
    removeEventListener('resize',queue)
    if (pending != null) cancelAnimationFrame(pending)
    undo()
    delete globalThis.pitterResetWidth
  }
  measure()
})()`
