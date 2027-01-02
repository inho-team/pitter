const { contextBridge, ipcRenderer } = require('electron')
const channel = 'pitter:extension'
/** @type {import('./page-bridge.js').ExtensionPageBridge} */
const extensionPage = {
  call: (method, args) => ipcRenderer.invoke(channel, method, args),
  listen: (fn) => void ipcRenderer.on(channel, (_, event, ...args) => fn(event, ...args)),
}
contextBridge.exposeInMainWorld('pitterExtension', extensionPage)

contextBridge.executeInMainWorld({
  func: () => {
    const { chrome, pitterExtension: bridge } = globalThis
    if (!chrome?.runtime?.id) return
    const listeners = new Map()
    const event = (type) => {
      const all = new Set()
      listeners.set(type, all)
      return {
        addListener: (fn) => all.add(fn),
        removeListener: (fn) => all.delete(fn),
        hasListener: (fn) => all.has(fn),
        hasListeners: () => all.size > 0,
      }
    }
    bridge.listen((type, ...args) => listeners.get(type)?.forEach((fn) => fn(...args)))
    const call =
      (method) =>
      (...args) => {
        const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined
        const result = bridge.call(method, args)
        return callback ? void result.then(callback, () => callback()) : result
      }
    const methods = (name, keys) => Object.fromEntries(keys.map((key) => [key, call(name + '.' + key)]))
    chrome.runtime.onInstalled = event('installed')
    Object.assign(chrome.tabs, methods('tabs', ['query', 'create', 'remove', 'get']))
    chrome.cookies = methods('cookies', ['get', 'getAll', 'set', 'remove'])
    const action = {
      ...methods('action', [
        'setBadgeText',
        'setTitle',
        'setPopup',
        'setBadgeBackgroundColor',
        'setBadgeTextColor',
        'enable',
        'disable',
        'openPopup',
      ]),
      onClicked: event('action'),
    }
    // Loading any extension makes Chromium put its own chrome.action back in running workers. Its methods succeed
    // without doing anything, so change that object instead of replacing it.
    if (chrome.action) Object.defineProperties(chrome.action, Object.getOwnPropertyDescriptors(action))
    else chrome.action = action
    chrome.contextMenus = {
      ...methods('menu', ['update', 'remove', 'removeAll']),
      create: (item, cb) => {
        const id = item.id ?? crypto.randomUUID()
        const result = bridge.call('menu.create', [{ ...item, id }])
        if (cb) void result.then(cb)
        return id
      },
      onClicked: event('menu'),
    }
    chrome.sidePanel = methods('sidePanel', ['setPanelBehavior', 'open', 'close'])
    if (chrome.storage)
      Object.defineProperty(chrome.storage, 'sync', { value: methods('sync', ['get', 'set', 'remove', 'clear']) })
  },
})
