/** Inline styles share the CSS scale, including portals outside the app shell. */
export const layers = {
  raised: 'var(--z-raised)',
  control: 'var(--z-control)',
  dropdown: 'var(--z-dropdown)',
  drawer: 'var(--z-drawer)',
  overlay: 'var(--z-overlay)',
  dialog: 'var(--z-dialog)',
  nested: 'var(--z-nested)',
  modal: 'var(--z-modal)',
  popover: 'var(--z-popover)',
  drag: 'var(--z-drag)',
} as const

export type Layer = (typeof layers)[keyof typeof layers]
