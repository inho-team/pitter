import { dialog } from 'electron'
import { koreanText } from '@pitter/protocol'

const prompts = {
  upload: 'Allow the agent to upload a new file here? People with access to the folder may see it.',
  mkdir: 'Allow the agent to create this Google Drive folder?',
  replace: 'Allow the agent to replace this Google Drive file?',
  move: 'Allow the agent to move this item? People with access to the destination may see it.',
  trash: 'Allow the agent to move this item to the trash? Google Drive deletes it after 30 days.',
}

export function confirmDrive(ko: () => boolean) {
  const label = (s: string) => (ko() ? koreanText(s) : s)
  const clean = (s: string) => s.replace(/[\r\n\t\u202a-\u202e\u2066-\u2069]/gu, ' ')
  return async (action: keyof typeof prompts, name: string, folder: string) => {
    const result = await dialog.showMessageBox({
      type: 'warning',
      message: label(prompts[action]),
      detail: clean(folder) + ' / ' + clean(name),
      buttons: [label('Cancel'), label('Allow once')],
      cancelId: 0,
      defaultId: 0,
    })
    return result.response === 1
  }
}
