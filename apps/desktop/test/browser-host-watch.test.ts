import { setImmediate } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { setup, site } from './host-fixture.js'
import { clipboard, Menu, dialog } from 'electron'

test('the first document starts before a new tab can answer display commands', async () => {
  const { api, p, wc } = setup('user')
  wc.getURL = () => ''
  p.emulation.view = 'mobile-m'
  wc.debugger.sendCommand.mockReturnValueOnce(new Promise(() => {}))
  api.navigate(p.id, site + '/first')
  await setImmediate()
  expect(wc.loadURL).toHaveBeenCalledExactlyOnceWith(site + '/first')
})

test('the visible tab routes page menu commands to the right page, frame coordinates and destination', () => {
  const { p, wc, runtime, events, win } = setup('user')
  const actions = { copyImageAt: vi.fn(), downloadURL: vi.fn(), print: vi.fn(), replaceMisspelling: vi.fn() }
  Object.assign(wc, actions)
  const learn = vi.fn()
  Object.assign(wc.session, { addWordToSpellCheckerDictionary: learn })
  const popup = vi.fn()
  vi.mocked(Menu.buildFromTemplate).mockReturnValue(Object.assign({ popup }, {} as Electron.Menu))
  runtime.watch(p)
  const open = (params: object) => {
    wc.emit('context-menu', {}, { x: 12, y: 21, pageURL: site, selectionText: '', editFlags: {}, ...params })
    const menu = vi.mocked(Menu.buildFromTemplate).mock.calls.at(-1)![0]
    return (label: string) => Reflect.apply(menu.find((item) => item.label === label)!.click!, null, [])
  }
  const page = open({})
  expect(popup).toHaveBeenCalledWith({ window: win })
  page('Back')
  page('Reload')
  page('Print…')
  expect(wc.navigationHistory.goBack).toHaveBeenCalledOnce()
  expect(wc.reload).toHaveBeenCalledOnce()
  expect(actions.print).toHaveBeenCalledWith({})
  const image = open({ linkURL: site, srcURL: site + '/image', mediaType: 'image', hasImageContents: true })
  image('Open Link in New Tab')
  image('Save Image')
  image('Copy Image')
  image('Copy Link Address')
  expect(events.openFrom).toHaveBeenCalledWith(p.id, { url: site }, true)
  expect(actions.downloadURL).toHaveBeenCalledWith(site + '/image')
  expect(actions.copyImageAt).toHaveBeenCalledWith(12, 21)
  expect(clipboard.writeText).toHaveBeenCalledWith(site)
  const edit = open({
    selectionText: '  a b ',
    isEditable: true,
    misspelledWord: 'teh',
    dictionarySuggestions: ['the'],
  })
  edit('the')
  edit('Add to Dictionary')
  edit('Search Google for “a b”')
  expect(actions.replaceMisspelling).toHaveBeenCalledWith('the')
  expect(learn).toHaveBeenCalledWith('teh')
  expect(events.openFrom).toHaveBeenLastCalledWith(p.id, { search: 'a b' }, false)
  p.placed = false
  wc.emit('context-menu', {}, {})
  expect(popup).toHaveBeenCalledTimes(3)
})

test('leaving a visible user tab defaults to staying, while hidden pages never open a dialog', () => {
  const { p, wc, runtime } = setup('user')
  runtime.watch(p)
  const event = { preventDefault: vi.fn() }
  vi.mocked(dialog.showMessageBoxSync).mockReturnValueOnce(1).mockReturnValueOnce(0)
  wc.emit('will-prevent-unload', event)
  expect(dialog.showMessageBoxSync).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ defaultId: 1, cancelId: 1 }),
  )
  expect(event.preventDefault).not.toHaveBeenCalled()
  wc.emit('will-prevent-unload', event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  p.placed = false
  wc.emit('will-prevent-unload', event)
  expect(dialog.showMessageBoxSync).toHaveBeenCalledTimes(2)
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
})

test('page replacement resets blank history and a crashed user tab remains available to reload', () => {
  const { p, wc, runtime, events } = setup('user')
  runtime.watch(p)
  p.blank = true
  wc.emit('did-navigate', {}, 'about:blank')
  expect(wc.navigationHistory.clear).not.toHaveBeenCalled()
  wc.emit('did-navigate', {}, site)
  expect(wc.navigationHistory.clear).toHaveBeenCalledOnce()
  expect(wc.setZoomFactor).toHaveBeenCalledWith(1.25)
  wc.emit('before-input-event', {}, { type: 'keyDown', key: 'x' })
  expect(p.dirty).toBe(true)
  wc.emit('did-navigate', {}, site + '/next')
  expect(p.dirty).toBeUndefined()
  wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 9 })
  expect(events.state).toHaveBeenLastCalledWith(p.id, { loading: false, error: { code: 9, text: 'renderer crashed' } })
  expect(runtime.pages.get(p.id)).toBe(p)
})
