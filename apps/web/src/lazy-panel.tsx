import { lazy, Suspense, type ComponentType } from 'react'

/** Keep the rest of the workspace interactive while a panel and its styles arrive. */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>) {
  const Panel = lazy(async () => ({ default: await load() }))
  return function DeferredPanel(props: P) {
    return (
      <Suspense fallback={null}>
        <Panel {...props} />
      </Suspense>
    )
  }
}
