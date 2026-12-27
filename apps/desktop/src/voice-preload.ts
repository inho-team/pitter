import { ipcRenderer } from 'electron'
ipcRenderer.on('voice-hud', (_e, data: { label: string; preview: string; level: number }) => {
  document.querySelector('strong')!.textContent = data.label
  document.querySelector('meter')!.value = data.level
  document.querySelector('div')!.textContent = data.preview
})
