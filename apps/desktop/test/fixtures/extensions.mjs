// Local bundle for exercising the host contract without loading Chromium extensions.
export function createEngine(host) {
  const events = []
  return {
    host,
    events,
    window() {
      events.push('window')
    },
    start() {
      events.push('start')
    },
    opened(partition) {
      events.push(['opened', partition])
    },
    attached(page) {
      events.push(['attached', page])
    },
    active(page) {
      events.push(['active', page])
    },
    napped(page) {
      events.push(['napped', page])
    },
    closed(partition, page) {
      events.push(['closed', partition, page])
    },
    tabsChanged() {
      events.push('tabs')
    },
    async ready(partition) {
      events.push(['ready', partition])
    },
    panel(id, make) {
      if (id === 'notes') return make(host.profiles()[0].partition)
    },
    async list(profile) {
      return host.ids('enabled', profile).map((id) => ({ id }))
    },
    installed(profile) {
      return host.ids('enabled', profile)
    },
    async importable(source, from) {
      return source === 'chrome' && from === 'work'
    },
    async act(action) {
      events.push(action)
      return { ok: true }
    },
    async drop(profile) {
      events.push(['drop', profile.id])
    },
    async close() {
      events.push('close')
    },
  }
}
