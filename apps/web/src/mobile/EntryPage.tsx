import type { ReactNode } from 'react'
import { BrandMark } from '../theme/BrandMark.js'
import { UI_FONT } from '../theme/fonts.js'
import './entry-page.css'

/** The pages before the app opens: pairing this device, and the lost connection. */
export function EntryPage({
  title,
  text,
  children,
  ...rest
}: {
  title: string
  text: string
  children: ReactNode
  'data-offline'?: boolean
}) {
  return (
    <div className="kr entry-page" style={{ fontFamily: UI_FONT }} {...rest}>
      <main>
        <BrandMark height={48} />
        <h1>{title}</h1>
        <p>{text}</p>
        {children}
      </main>
    </div>
  )
}
