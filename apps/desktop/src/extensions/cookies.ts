import { permits, type Entry, type Profile } from './model.js'

type Request = {
  storeId?: string
  url?: string
  name?: string
  value?: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  expirationDate?: number
}

export async function cookies(p: Profile, e: Entry, method: string, data: Request) {
  if (!e.info.permissions.includes('cookies') || (data.storeId !== undefined && data.storeId !== '0'))
    throw new Error('Permission denied')
  const { url, name, domain } = data
  if (url !== undefined && !permits(e.manifest, url)) throw new Error('Permission denied')
  const jar = p.ses.cookies
  if (method === 'cookies.getAll') {
    const rows = await jar.get({ url, name, domain, path: data.path, secure: data.secure })
    return rows
      .filter((row) => {
        if (!row.domain) return false
        const host = row.domain.replace(/^\./, '')
        return (
          permits(e.manifest, 'https://' + host + '/') || (!row.secure && permits(e.manifest, 'http://' + host + '/'))
        )
      })
      .map((row) => ({ ...row, storeId: '0' }))
  }
  if (!url || typeof name !== 'string') throw new Error('Missing cookie details')
  if (method === 'cookies.remove') {
    await jar.remove(url, name)
    return { url, name, storeId: '0' }
  }
  if (method === 'cookies.set') {
    if (domain && domain.replace(/^\./, '') !== new URL(url).hostname) throw new Error('Permission denied')
    const { path, secure, httpOnly, expirationDate } = data
    await jar.set({ url, name, value: data.value ?? '', domain, path, secure, httpOnly, expirationDate })
  } else if (method !== 'cookies.get') throw new Error('Unknown action')
  const first = (await jar.get({ url, name }))[0]
  return first ? { ...first, storeId: '0' } : null
}
