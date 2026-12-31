import { lazy, Suspense, useState, type ComponentType } from 'react'
import { Recovery } from './errors/recovery.js'

/** Keep the rest of the workspace interactive while a panel and its styles arrive. */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>) {
  // Reuse successful imports on reopen. A retry remounts Content without the rejected lazy loader.
  let loaded: ComponentType<P> | undefined
  function Content(props: P) {
    const [Panel] = useState(
      () =>
        loaded ??
        lazy(async () => {
          loaded = await load()
          return { default: loaded }
        }),
    )
    return (
      <Suspense fallback={null}>
        <Panel {...props} />
      </Suspense>
    )
  }
  return function DeferredPanel(props: P) {
    return (
      <Recovery area="panel">
        <Content {...props} />
      </Recovery>
    )
  }
}
