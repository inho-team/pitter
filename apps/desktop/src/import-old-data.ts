import { dialog } from 'electron'
import { copyOldData } from './old-data.js'

/** Copies the data of the previous version. Returns false after telling the user that it did not work. */
export function importOldData(from: string, to: string, ko: () => boolean): boolean {
  let result: ReturnType<typeof copyOldData> | 'failed'
  try {
    result = copyOldData(from, to)
  } catch (e) {
    console.error('[pitter] Could not copy the old data', (e as NodeJS.ErrnoException).code)
    result = 'failed'
  }
  // Starting empty would look like the settings were lost, and the data would not be copied next time either. Tell the user and quit.
  if (result !== 'running' && result !== 'failed') return true
  dialog.showErrorBox(
    ko() ? '이전 버전의 데이터를 가져오지 못했습니다' : 'Could not import data from the previous version',
    result === 'running'
      ? ko()
        ? '이전 버전의 Pitter가 켜져 있습니다. 메뉴 막대에서 종료한 뒤 다시 여세요.'
        : 'The previous version of Pitter is still running. Quit it from the menu bar, then open Pitter again.'
      : ko()
        ? '이전 버전이 켜져 있으면 종료하고, 디스크 여유 공간을 확인한 뒤 다시 여세요. 기존 데이터는 그대로 있습니다.'
        : 'Quit the previous version if it is running, check free disk space, then open Pitter again. Your existing data is unchanged.',
  )
  return false
}
