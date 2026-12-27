import { lazy, Suspense, type ComponentProps } from 'react'
// The chat composer and queue use these styles even before the first answer.
import './markdown.css'

const Renderer = lazy(() => import('./Markdown.js').then((m) => ({ default: m.Markdown })))

/** Keep streaming text visible while the Markdown parser loads. */
export function Markdown(props: ComponentProps<typeof Renderer>) {
  return (
    <Suspense
      fallback={
        <div className="md" style={{ whiteSpace: 'pre-wrap' }}>
          {props.text}
        </div>
      }
    >
      <Renderer {...props} />
    </Suspense>
  )
}
