import { app, dialog, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GoogleCalendar } from '@pitter/server'
import { googleAuth } from './google-auth.js'
import type { Cipher } from './login-store.js'

export function desktopCalendar(ko: () => boolean, cipher: Cipher | undefined) {
  return new GoogleCalendar(
    googleAuth({
      file: join(app.getPath('userData'), 'google-calendar.enc'),
      cipher: app.isPackaged ? cipher : undefined,
      open: (url) => shell.openExternal(url),
      ko,
      credentials: async () => {
        const file =
          process.env.PITTER_GOOGLE_CLIENT_FILE ??
          (
            await dialog.showOpenDialog({
              title: ko()
                ? 'Google 데스크톱 OAuth 클라이언트 파일을 선택하세요.'
                : 'Choose a Google desktop OAuth client file',
              properties: ['openFile'],
              filters: [{ name: 'Google OAuth', extensions: ['json'] }],
            })
          ).filePaths[0]
        if (!file) throw new Error('Canceled')
        return JSON.parse(readFileSync(file, 'utf8')).installed
      },
    }),
  )
}
