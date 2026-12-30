import type { Context, Hono } from 'hono'
import type { DriveService } from './drive-service.js'
import { DriveFailure } from '@pitter/connections/drive'

export class GoogleAuthError extends Error {
  constructor(readonly reason: 'signin' | 'network' | 'storage') {
    super(reason)
  }
}

function failure(c: Context, error: unknown) {
  if (error instanceof GoogleAuthError) {
    if (error.reason === 'storage')
      return c.json({ code: 'internal', message: 'Unlock the keychain on this computer and try again.' }, 503)
    if (error.reason === 'network')
      return c.json({ code: 'internal', message: 'Could not reach Google Drive. Try again later.' }, 502)
  }
  return c.json({ code: 'forbidden', message: 'Sign in to Google Drive on this computer and try again.' }, 403)
}

export async function driveFiles(c: Context, drive: DriveService | undefined, actor: 'desktop' | 'agent' | 'phone') {
  if (!drive) return c.json({ code: 'not_found', message: 'Manage Google Drive on the computer running Pitter.' }, 404)
  try {
    return await drive.handle(c, actor)
  } catch (error) {
    if (error instanceof GoogleAuthError) return failure(c, error)
    if (error instanceof DriveFailure && error.status === 400)
      return c.json({ code: 'bad_request', message: 'Check the Google Drive request and try again.' }, 400)
    if (error instanceof DriveFailure && error.status === 401) return failure(c, error)
    if (error instanceof DriveFailure && error.status === 403)
      return c.json({ code: 'forbidden', message: 'Check access to this Google Drive folder and try again.' }, 403)
    return c.json(
      { code: 'internal', message: 'Could not complete the Google Drive request. Check the file and try again.' },
      502,
    )
  }
}
export function mountDrive(
  app: Hono,
  drive: DriveService | undefined,
  openPhone?: (c: Context, action: 'open' | 'files' | 'close') => boolean,
) {
  const login = drive?.login
  app.use('/api/v1/drive/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (openPhone) {
      const action = c.req.path.slice('/api/v1/drive/'.length)
      if ((action !== 'open' && action !== 'files' && action !== 'close') || c.req.method !== 'POST')
        return c.json({ code: 'forbidden', message: 'Manage Google Drive on the computer running Pitter.' }, 403)
      if (!openPhone(c, action)) return c.json({ code: 'locked', message: 'Open the admin lock.' }, 403)
    }
    return next()
  })
  const run = async (c: Context, action: 'open' | 'connect' | 'disconnect') => {
    if (!login)
      return c.json({ code: 'not_found', message: 'Manage Google Drive on the computer running Pitter.' }, 404)
    try {
      if (action === 'disconnect') await drive!.disconnect()
      if (action === 'connect') await login.connect()
      return c.json({ connected: login.status().connected, manage: !openPhone })
    } catch (error) {
      return failure(c, error)
    }
  }
  app.post('/api/v1/drive/close', (c) => c.json({ ok: true }))
  app.post('/api/v1/drive/files', (c) => driveFiles(c, drive, openPhone ? 'phone' : 'desktop'))
  app.post('/api/v1/drive/open', (c) => run(c, 'open'))
  app.post('/api/v1/drive/connect', (c) => run(c, 'connect'))
  app.post('/api/v1/drive/disconnect', (c) => run(c, 'disconnect'))
}
