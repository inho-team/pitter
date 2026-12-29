import { ActionButton } from '../theme/ActionButton.js'
import { layers } from '../theme/layers.js'
import { useState } from 'react'
import type { Member, Team, WorkflowInput, WorkflowNode } from '@pitter/protocol'
import { useI18n, type Translate } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { TextArea, TextInput } from '../theme/field.js'
import { Section } from '../theme/form.js'
import { Select, type OptionGroup } from '../theme/pick.js'
import { TimeInput } from '../theme/when.js'

/** Teams and bots that can take work. A team without a lead cannot be picked. */
export function targetOptions(t: Translate, teams: Team[], members: Member[]): OptionGroup[] {
  return [
    {
      label: t('wf.teams'),
      options: teams.map((team) => {
        const lead = members.find((m) => m.id === team.leadId)
        return { value: 'team:' + team.id, label: team.name, sub: lead?.name ?? t('wf.noLead'), disabled: !lead }
      }),
    },
    { label: t('wf.agent'), options: members.map((m) => ({ value: m.id, label: m.name, sub: m.role })) },
  ]
}

/** The same list for the native selects in the workflow editor properties. */
export function Targets({ teams, members }: { teams: Team[]; members: Member[] }) {
  const { t } = useI18n()
  return targetOptions(t, teams, members).map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.options.map((o) => (
        <option key={o.value} value={o.value} disabled={!!o.disabled}>
          {o.value.startsWith('team:') ? `${o.label} · ${o.sub}` : o.label}
        </option>
      ))}
    </optgroup>
  ))
}

type Props = {
  teams: Team[]
  members: Member[]
  initial: string
  onClose: () => void
  onCreate: (input: WorkflowInput) => Promise<void>
}
export function ProcessDialog(p: Props) {
  const { t } = useI18n()
  const [chatRule, setChatRule] = useState('')
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState<'trigger.manual' | 'trigger.schedule' | 'trigger.ticket'>('trigger.manual')
  const [time, setTime] = useState('09:00')
  const [busy, setBusy] = useState(false)
  const next = () => ({ who: p.initial, instructions: '' })
  const [steps, setSteps] = useState([next()])
  const label = (who: string) =>
    p.teams.find((team) => 'team:' + team.id === who)?.name ?? p.members.find((m) => m.id === who)?.name
  const valid = (who: string) =>
    who.startsWith('team:') ? p.teams.some((team) => 'team:' + team.id === who && team.leadId) : !!label(who)
  const create = async () => {
    setBusy(true)
    const nodes: WorkflowNode[] = [
      {
        id: 'start',
        title: t(`wf.kind.${trigger}`),
        sub: trigger === 'trigger.schedule' ? time : '',
        kind: trigger,
        x: 40,
        y: 42,
        config:
          trigger === 'trigger.schedule' ? { daily: time } : trigger === 'trigger.ticket' ? { event: 'created' } : {},
      },
    ]
    steps.forEach(({ who, instructions }, i) => {
      const title = label(who)!
      nodes.push({
        id: 'step' + i,
        title,
        sub: instructions.trim().slice(0, 120),
        x: 40,
        y: 160 + i * 116,
        kind: 'agent.assign',
        config: {
          who,
          chatOnly: true,
          instructions:
            instructions.trim() +
            (trigger === 'trigger.ticket' ? '\n{{ticket.key}} {{ticket.title}}\n{{ticket.body}}' : ''),
        },
      })
    })
    try {
      await p.onCreate({
        name: name.trim(),
        ...(trigger !== 'trigger.ticket' && chatRule.trim() ? { chatRule: chatRule.trim() } : {}),
        nodes,
        edges: steps.map((_, i) => ({ id: 'e' + i, from: nodes[i]!.id, to: nodes[i + 1]!.id })),
      })
    } catch {
      // flowsCall already notified the user. Keep the form open for retry.
      setBusy(false)
    }
  }
  const put = (i: number, patch: Partial<(typeof steps)[number]>) =>
    setSteps(steps.map((s, j) => (i === j ? { ...s, ...patch } : s)))
  return (
    <DialogFrame
      title={t('wf.addProcess')}
      maxWidth={590}
      zIndex={layers.modal}
      onClose={p.onClose}
      footer={
        <>
          <ActionButton onClick={p.onClose}>{t('member.cancel')}</ActionButton>
          <ActionButton
            variant="primary"
            disabled={
              busy ||
              !name.trim() ||
              (trigger === 'trigger.schedule' && !time) ||
              steps.some((s) => !s.instructions.trim() || !valid(s.who))
            }
            onClick={() => void create()}
          >
            {t('wf.createProcess')}
          </ActionButton>
        </>
      }
    >
      <div className="ui-form">
        <TextInput
          autoFocus
          label={t('wf.processName')}
          maxLength={64}
          value={name}
          placeholder={t('wf.processExample')}
          onChange={setName}
        />
        <div className="ui-pair">
          <Select<typeof trigger>
            label={t('wf.startWhen')}
            value={trigger}
            onChange={setTrigger}
            options={[
              { value: 'trigger.manual', label: t('wf.manualCalendar') },
              { value: 'trigger.schedule', label: t('wf.eachDay') },
              { value: 'trigger.ticket', label: t('wf.ticketCreated') },
            ]}
          />
          {trigger === 'trigger.schedule' && (
            <TimeInput label={t('wf.eachDay')} required value={time} onChange={setTime} />
          )}
        </div>
        {trigger !== 'trigger.ticket' && (
          <TextArea
            label={t('wf.rules')}
            hint={t('wf.ruleHelp')}
            rows={2}
            maxLength={800}
            value={chatRule}
            onChange={setChatRule}
            placeholder={t('wf.ruleHint')}
          />
        )}
        <Section title={t('wf.steps')} count={String(steps.length)} hint={t('wf.processHint')}>
          <ol className="ui-steps">
            {steps.map((step, i) => (
              <li key={i}>
                <div className="ui-line">
                  <b>{i + 1}</b>
                  <Select
                    aria-label={t('wf.who') + ' ' + (i + 1)}
                    value={step.who}
                    placeholder={t('wf.who')}
                    options={targetOptions(t, p.teams, p.members)}
                    onChange={(who) => put(i, { who })}
                  />
                  {steps.length > 1 && (
                    <ActionButton size="small" onClick={() => setSteps(steps.filter((_, j) => i !== j))}>
                      {t('wf.deleteStep')}
                    </ActionButton>
                  )}
                </div>
                <TextArea
                  aria-label={t('wf.instructions') + ' ' + (i + 1)}
                  placeholder={t('wf.stepHint')}
                  maxLength={4000}
                  value={step.instructions}
                  onChange={(instructions) => put(i, { instructions })}
                />
              </li>
            ))}
          </ol>
          <ActionButton disabled={steps.length >= 59} onClick={() => setSteps([...steps, next()])}>
            + {t('wf.addTask')}
          </ActionButton>
        </Section>
      </div>
    </DialogFrame>
  )
}
