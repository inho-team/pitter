// Count pending requests too. A late response must not displace a newer request.
export function iconCache(limit = 200) {
  const entries = new Map<string, Promise<string | undefined>>()
  let closed = false
  function remove(key: string) {
    const pending = entries.get(key)
    entries.delete(key)
    void pending?.then((url) => {
      if (url) URL.revokeObjectURL(url)
    })
  }
  return {
    get(key: string, load: () => Promise<Blob | undefined>) {
      if (closed) return Promise.resolve(undefined)
      const hit = entries.get(key)
      if (hit) {
        entries.delete(key)
        entries.set(key, hit)
        return hit
      }
      if (entries.size >= limit) remove(entries.keys().next().value!)
      const pending: Promise<string | undefined> = Promise.resolve()
        .then(load)
        .then((blob) => (blob && entries.get(key) === pending ? URL.createObjectURL(blob) : undefined))
        .catch(() => undefined)
        .then((url) => {
          if (!url && entries.get(key) === pending) entries.delete(key)
          return url
        })
      entries.set(key, pending)
      return pending
    },
    dispose() {
      closed = true
      for (const key of entries.keys()) remove(key)
    },
  }
}
