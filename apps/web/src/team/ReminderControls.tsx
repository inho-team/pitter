import { useState } from 'react'
import { defaultTriggers, triggerKinds, type PersonalChange, type PersonalState } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

type Snooze = Extract<PersonalChange, { op: 'snooze' }>
type Save = (change: PersonalChange) => Promise<boolean>
export function SnoozeMenu({ target, save, until }: { target: string; save: Save; until?: number | undefined }) {
  const { t, lang } = useI18n()
  const [saved, setSaved] = useState<string>()
  const durations = ['hour', 'today', 'week', 'off'] as const
  return (
    <span>
      <select
        aria-label={t('assistant.snooze')}
        value=""
        onChange={async (e) => {
          const duration = durations.find((d) => d === e.target.value)
          if (duration && (await save({ op: 'snooze', target, duration } satisfies Snooze)))
            setSaved(t(`assistant.snooze.${duration}`))
        }}
      >
        <option value="" disabled>
          {t('assistant.snooze')}
        </option>
        {durations.map((d) => (
          <option key={d} value={d}>
            {t(`assistant.snooze.${d}`)}
          </option>
        ))}
      </select>
      <small role="status">{until ? new Date(until).toLocaleString(lang) : saved}</small>
    </span>
  )
}

export function ReminderControls({ state, save }: { state: PersonalState; save: Save }) {
  const { t } = useI18n()
  const triggers = state.rules.triggers ?? defaultTriggers
  return (
    <>
      <small>{t('assistant.sharedQuiet')}</small>
      {triggerKinds.map((kind) => {
        const rule = triggers[kind]
        const update = (change: Partial<typeof rule>) =>
          save({ op: 'rules', rules: { ...state.rules, triggers: { ...triggers, [kind]: { ...rule, ...change } } } })
        return (
          <fieldset key={kind} style={{ display: 'grid', gap: 6, minWidth: 0 }}>
            <legend>
              <label>
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) => void update({ enabled: e.target.checked })}
                />{' '}
                {t(`assistant.${kind}`)}
              </label>
            </legend>
            {(['minutes', 'cooldown', 'limit'] as const).map((field) => (
              <label className="ui-row" key={field}>
                {t(`assistant.${field}`)}
                <input
                  type="number"
                  min={1}
                  max={field === 'limit' ? 10 : 43200}
                  defaultValue={rule[field]}
                  key={rule[field]}
                  onBlur={(e) => {
                    const input = e.currentTarget
                    if (!input.value || !input.checkValidity()) input.value = String(rule[field])
                    else if (input.valueAsNumber !== rule[field])
                      void update({ [field]: input.valueAsNumber }).then((ok) => {
                        if (!ok) input.value = String(rule[field])
                      })
                  }}
                />
              </label>
            ))}
            <SnoozeMenu target={kind} save={save} until={state.snoozes?.[kind]} />
          </fieldset>
        )
      })}
      <small>{t('assistant.scheduledChecks')}</small>
    </>
  )
}
