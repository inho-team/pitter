import type { ComponentProps } from 'react'
import './form.css'

type Props = ComponentProps<'button'> & {
  variant?: 'primary' | 'danger' | undefined
  size?: 'small' | 'touch' | undefined
}

/** Keep native submit, form, ref and disabled behavior. Unspecified actions use the secondary style. */
export function ActionButton({ variant, size, className, ...props }: Props) {
  return <button {...props} className={['ui-btn', variant, size, className].filter(Boolean).join(' ')} />
}
