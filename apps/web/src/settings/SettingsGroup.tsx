import type { ReactNode } from 'react'

export function SettingsGroup({ title, fold, children }: { title: string; fold: boolean; children: ReactNode }) {
  if (fold)
    return (
      <details className="prefs-group" name="phone-settings-group">
        <summary>{title}</summary>
        {children}
      </details>
    )
  return (
    <section className="prefs-group" aria-label={title}>
      {children}
    </section>
  )
}
