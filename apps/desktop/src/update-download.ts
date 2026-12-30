import { session, type DownloadItem } from 'electron'

// Downloads only in a memory session that does not mix with ordinary browser downloads.
export function download(url: string, path: string, progress: (n: number) => void) {
  const ses = session.fromPartition('pitter-release')
  return new Promise<void>((resolve, reject) => {
    let item: DownloadItem | undefined
    const failed = () => {
      clearTimeout(timer)
      ses.off('will-download', start)
      reject(Error('Download failed'))
    }
    const start = (_e: Electron.Event, d: DownloadItem) => {
      if (d.getURLChain()[0] !== url) {
        d.cancel()
        failed()
        return
      }
      item = d
      d.setSavePath(path)
      let last = 0
      d.on('updated', () => {
        const total = d.getTotalBytes()
        if (total <= 0) return
        const percent = Math.min(100, Math.floor((100 * d.getReceivedBytes()) / total))
        if (percent !== last) progress((last = percent))
      })
      d.once('done', (_, state) => {
        clearTimeout(timer)
        if (state === 'completed') resolve()
        else failed()
      })
    }
    const timer = setTimeout(() => {
      item?.cancel()
      failed()
    }, 600000)
    ses.once('will-download', start)
    try {
      ses.downloadURL(url)
    } catch {
      failed()
    }
  })
}
