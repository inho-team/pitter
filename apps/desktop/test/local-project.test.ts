import { expect, test, vi } from 'vitest'
import { dialog, ipcMain } from 'electron'
import { projectDialogs } from '../src/local-project.js'
import { OPEN_LOCAL_PROJECT } from '../src/commands.js'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
}))

const owner = { isVisible: () => true, isDestroyed: () => false } as Electron.BrowserWindow
const dialogs = () =>
  projectDialogs(
    () => owner,
    () => false,
  )

test('only the native selection from the current window grants a folder', async () => {
  const open = vi.fn()
  const trusted = {} as Electron.IpcMainInvokeEvent
  let active = true
  dialogs().listen((e) => e === trusted && active, open)
  const invoke = vi.mocked(ipcMain.handle).mock.calls.find(([key]) => key === OPEN_LOCAL_PROJECT)![1]
  await invoke({} as Electron.IpcMainInvokeEvent)
  expect(dialog.showOpenDialog).not.toHaveBeenCalled()
  const picker = vi.mocked(dialog.showOpenDialog)
  picker.mockResolvedValueOnce({ canceled: true, filePaths: ['/cancelled'] })
  await invoke(trusted)
  picker.mockResolvedValueOnce({ canceled: false, filePaths: ['/old'] })
  const pending = invoke(trusted)
  active = false
  await pending
  expect(open).not.toHaveBeenCalled()
  active = true
  picker.mockResolvedValueOnce({ canceled: false, filePaths: ['/a folder'] })
  await invoke(trusted, '/injected')
  expect(open).toHaveBeenCalledExactlyOnceWith('/a folder')
})

test('CLI requests require a visible unambiguous path and explicit approval', async () => {
  const { approveLocalProject } = dialogs()
  expect(await approveLocalProject('/project\nmisleading')).toBe(false)
  expect(await approveLocalProject('/project\u202Ehidden')).toBe(false)
  expect(dialog.showMessageBox).not.toHaveBeenCalled()
  const box = vi.mocked(dialog.showMessageBox)
  box.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
  expect(await approveLocalProject('/project')).toBe(false)
  box.mockResolvedValueOnce({ response: 1, checkboxChecked: false })
  const accepted = approveLocalProject('/project')
  expect(await approveLocalProject('/other')).toBe(false)
  expect(await accepted).toBe(true)
  expect(box).toHaveBeenLastCalledWith(
    owner,
    expect.objectContaining({ defaultId: 0, detail: expect.stringContaining('/project') }),
  )
})
