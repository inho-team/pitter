export type MotifProps = Record<string, string | number | boolean>
type Update = 'init' | 'propsChanged' | 'preview' | 'commit'
type Message = { type: Update; props: MotifProps } | { type: 'resize'; height: number }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Only declared scalar fields can cross the editor boundary. */
export function readMotifMessage(value: unknown, defaults: MotifProps): Message | undefined {
  if (!record(value)) return
  const { type, height } = value
  if (type === 'resize') {
    if (typeof height === 'number' && Number.isInteger(height) && height > 0 && height <= 4096) return { type, height }
    return
  }
  if (type !== 'init' && type !== 'propsChanged' && type !== 'preview' && type !== 'commit') return
  const props = readProps(value.props, defaults)
  if (props) return { type, props }
}

function readProps(fields: unknown, defaults: MotifProps): MotifProps | undefined {
  if (!record(fields)) return
  const props: MotifProps = {}
  for (const key of Object.keys(defaults)) {
    if (!Object.hasOwn(fields, key) || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    const v = fields[key]
    if (typeof v !== typeof defaults[key]) return
    if (
      (typeof v === 'string' && v.length <= 4096) ||
      (typeof v === 'number' && Number.isFinite(v)) ||
      typeof v === 'boolean'
    )
      props[key] = v
    else return
  }
  return props
}

type Handlers = { preview(props: MotifProps): void; commit(props: MotifProps): void; resize?(height: number): void }

/** Each panel owns a single pending preview. Only a changed commit writes history. */
export function motifParameters(defaults: MotifProps, handlers: Handlers) {
  const schema = { ...defaults }
  let saved = { ...schema }
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: MotifProps | undefined
  function clear() {
    clearTimeout(timer)
    timer = undefined
    pending = undefined
  }
  return {
    receive(value: unknown) {
      const m = readMotifMessage(value, schema)
      if (!m) return
      if (m.type === 'resize') return handlers.resize?.(m.height)
      if (m.type === 'preview') {
        pending = { ...saved, ...pending, ...m.props }
        timer ??= setTimeout(() => {
          timer = undefined
          if (pending) handlers.preview({ ...pending })
        }, 250)
      } else if (m.type === 'commit') {
        const restore = !!pending
        clear()
        if (!Object.keys(m.props).some((key) => m.props[key] !== saved[key])) {
          if (restore) handlers.preview({ ...saved })
          return
        }
        saved = { ...saved, ...m.props }
        handlers.commit({ ...saved })
      }
    },
    sync(props: MotifProps, type: 'init' | 'propsChanged' = 'propsChanged') {
      const m = readMotifMessage({ type, props }, schema)
      if (!m || m.type === 'resize') throw new TypeError('Invalid motif properties')
      clear()
      saved = { ...saved, ...m.props }
      return { type, props: { ...saved } }
    },
    dispose: clear,
  }
}
