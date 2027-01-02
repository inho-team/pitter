import type { TicketQuestion } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'

type Props = { question: TicketQuestion; disabled: boolean; send: (body: string, id: string) => Promise<void> }
export function TicketQuestions({ question, disabled, send }: Props) {
  const { t } = useI18n()
  const [choices, setChoices] = useState<Record<string, string[]>>({})
  return (
    <section style={{ display: 'grid', gap: 10 }}>
      <strong>{t('ticket.status.needs_you')}</strong>
      {question.decisions.map((d) => {
        const selected = Object.hasOwn(choices, d.prompt) ? choices[d.prompt]! : []
        const answer = (labels: string[]) => send(d.prompt + ' → ' + labels.join(', '), question.eventId)
        return (
          <fieldset key={d.prompt} disabled={disabled} style={{ border: 0, padding: 0, minWidth: 0 }}>
            <legend>{d.prompt}</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {d.options.map(({ label, detail }, i) => (
                <button
                  type="button"
                  className="ui-btn"
                  key={label}
                  aria-pressed={d.multi ? selected.includes(label) : undefined}
                  onClick={() => {
                    if (!d.multi) void answer([label])
                    else
                      setChoices({
                        ...choices,
                        [d.prompt]: selected.includes(label)
                          ? selected.filter((x) => x !== label)
                          : [...selected, label],
                      })
                  }}
                >
                  {label}
                  {d.recommended === i ? ' · ' + t('ticket.recommended') : ''}
                  {detail ? ' — ' + detail : ''}
                </button>
              ))}
              {d.multi && d.options.length > 0 && (
                <button
                  type="button"
                  className="ui-btn"
                  disabled={!selected.length}
                  onClick={() => void answer(selected)}
                >
                  {t('ticket.sendAnswer')}
                </button>
              )}
            </div>
          </fieldset>
        )
      })}
    </section>
  )
}
