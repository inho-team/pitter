import {
  starterOptions,
  refinedText,
  type InsertedStarter,
  type DraftLayers,
  type RefinePrompt,
} from '@pitter/protocol'

export type StarterField = {
  text: string
  onChange(text: string): void
  busy: boolean
  max?: number
  host?: string | undefined
  worktree?: string | undefined
  attachments?: boolean
}

export type StarterState = {
  selected?: InsertedStarter | undefined
  dismissed?: string
  pending?: boolean
  failed?: boolean
}

// Each editor owns one request. Invalidate it on edits, send, disconnect or unmount.
export class DraftRequest {
  private current?: object | undefined
  private change?: (text: string) => void
  bind(change: (text: string) => void) {
    this.change = change
  }
  invalidate = () => {
    this.current = undefined
  }

  async run(
    load: () => Promise<unknown>,
    finish: (draft: ReturnType<typeof refinedText>) => void,
    active: InsertedStarter | undefined,
    max: number,
  ) {
    const token = (this.current = {})
    let draft: ReturnType<typeof refinedText>
    try {
      draft = refinedText(await load(), active, max)
    } catch {
      // Refinement is optional and must never interfere with sending.
    }
    if (this.current !== token) return
    this.invalidate()
    finish(draft)
    if (draft) this.change?.(draft.text)
  }
}

export function starterControls(
  field: StarterField,
  layers: DraftLayers,
  language: RefinePrompt['language'],
  state: StarterState,
  set: (next: StarterState) => void,
  request: DraftRequest,
  load: ((input: RefinePrompt) => Promise<unknown>) | undefined,
) {
  const { text, onChange, max = 64000, busy, attachments } = field
  const { active, base, hint, choices } = starterOptions(text, state.selected, layers, language, max)
  const show = hint && state.dismissed !== base
  const refine =
    show && load && !attachments && !state.failed && base.length <= 16000
      ? () => {
          if (busy || state.pending) return
          set({ ...state, pending: true })
          void request.run(
            () => load({ text: base, language }),
            (draft) => set({ ...state, selected: draft?.selected ?? active, failed: !draft, pending: false }),
            active,
            max,
          )
        }
      : undefined
  return {
    choices: choices.map(({ name, next, disabled }) => ({
      name,
      selected: active?.name === name,
      disabled: busy || disabled,
      press: () => {
        set({ ...state, pending: false, selected: next.selected })
        onChange(next.text)
      },
    })),
    checkpoint: active?.name === 'starter_checkpoint',
    dismiss: show
      ? () => {
          request.invalidate()
          set({ ...state, dismissed: base, pending: false })
        }
      : undefined,
    refine,
  }
}
