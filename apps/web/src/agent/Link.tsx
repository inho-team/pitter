import { useLinkPreview } from './LinkPreview.js'
import { useWebLink } from '../browser/link-context.js'
import { ChatWebLink } from './ChatFiles.js'
import type { ReactNode } from 'react'

export function Link({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  const preview = useLinkPreview(href)
  const follow = useWebLink()
  if (!follow && href)
    return (
      <>
        <ChatWebLink href={href}>{children}</ChatWebLink>
        {preview.card}
      </>
    )
  return href ? (
    <>
      <a
        {...preview.props}
        href={href}
        onClick={(e) => {
          if (follow) {
            e.preventDefault()
            follow(e.nativeEvent, href, 'markdown')
          }
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && follow) {
            e.preventDefault()
            follow(e.nativeEvent, href, 'markdown')
          }
        }}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
      {preview.card}
    </>
  ) : (
    <>{children}</>
  )
}
