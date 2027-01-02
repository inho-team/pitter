import { ActionButton } from '../theme/ActionButton.js'
import { memberLabel, ENGINES, TEAM_WORKFLOWS, type Member, type Team, type TeamInput } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'
import { Select } from '../theme/pick.js'
import { Sheet } from './NewTabSheet.js'
import './phone-sheets.css'

const ENGINE_SUB: Record<Member['engine'], string> = { claude: 'Anthropic', codex: 'OpenAI', antigravity: 'Google' }

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span className="ui-label">{label}</span>
      {children}
    </label>
  )
}

function Buttons(p: { ok: string; disabled: boolean; onOk(): void; onCancel(): void }) {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
      <ActionButton onClick={p.onCancel} size="touch">
        {t('member.cancel')}
      </ActionButton>
      <ActionButton disabled={p.disabled} onClick={p.onOk} variant="primary" size="touch">
        {p.ok}
      </ActionButton>
    </div>
  )
}

/** 저장 중 표시와 실패 시 다시 누를 수 있게 하는 공통 처리. */
function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false)
  return {
    busy,
    run: (p: Promise<void>) => {
      setBusy(true)
      p.then(onClose, () => setBusy(false))
    },
  }
}

/** The add-bot sheet (mockup section 5.9): name, role and engine only. The rest is in the bot settings dialog. */
export function MemberSheet(p: {
  onSave(d: { name: string; role?: string; engine: Member['engine'] }): Promise<void>
  onConnectEngine(): void
  onClose(): void
}) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [engine, setEngine] = useState<Member['engine']>('claude')
  const [open, setOpen] = useState(false)
  const submit = useSubmit(p.onClose)
  const save = () => submit.run(p.onSave({ name: name.trim(), engine, ...(role.trim() ? { role: role.trim() } : {}) }))
  const row = (e: Member['engine'], head: boolean) => (
    <>
      <EngineMark agent={e} size={30} />
      <span style={{ display: 'flex', flexDirection: 'column', textAlign: 'left', flex: 1 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{t(`engine.${e}`)}</span>
        <span style={{ fontSize: 13, color: 'var(--muted)' }}>{ENGINE_SUB[e]}</span>
      </span>
      {head ? <ChevronDown size={14} /> : e === engine && <span style={{ color: 'var(--green)' }}>✓</span>}
    </>
  )
  return (
    <Sheet title={t('member.new')} onClose={p.onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Avatar m={{ name: name || '?', color: 'var(--muted2)' }} size={44} font={18} />
        </div>
        <Field label={t('member.name')}>
          <input value={name} onChange={(e) => setName(e.target.value)} className="ui-input touch" />
        </Field>
        <Field label={t('member.role')}>
          <input
            value={role}
            maxLength={60}
            placeholder={t('member.roleHint')}
            onChange={(e) => setRole(e.target.value)}
            className="ui-input touch"
          />
        </Field>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="ui-label">{t('member.engine')}</span>
          <div
            style={{ borderRadius: 12, border: '1px solid var(--line2)', background: 'var(--bg)', overflow: 'hidden' }}
          >
            <button
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              style={{
                width: '100%',
                height: 52,
                padding: '0 14px 0 10px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              {row(engine, true)}
            </button>
            {open && (
              <div role="listbox" aria-label={t('member.engine')}>
                {ENGINES.map((e) => (
                  <button
                    key={e}
                    role="option"
                    aria-selected={e === engine}
                    onClick={() => {
                      setEngine(e)
                      setOpen(false)
                    }}
                    style={{
                      width: '100%',
                      height: 48,
                      padding: '0 14px 0 10px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      borderTop: '1px solid var(--line)',
                      background: e === engine ? 'var(--active)' : 'transparent',
                    }}
                  >
                    {row(e, false)}
                  </button>
                ))}
                <button
                  onClick={p.onConnectEngine}
                  style={{
                    width: '100%',
                    height: 48,
                    paddingLeft: 50,
                    textAlign: 'left',
                    fontSize: 14,
                    color: 'var(--text3)',
                    borderTop: '1px solid var(--line)',
                  }}
                >
                  {t('member.connectEngine')}
                </button>
              </div>
            )}
          </div>
        </div>
        <Buttons ok={t('member.save')} disabled={!name.trim() || submit.busy} onOk={save} onCancel={p.onClose} />
      </div>
    </Sheet>
  )
}

/** The new-team sheet: name, bots and a workflow template. Color and the default space are set on a computer. */
export function NewTeamSheet(p: { members: Member[]; onCreate(input: TeamInput): Promise<void>; onClose(): void }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [workflow, setWorkflow] = useState<Team['workflow']>('review')
  const submit = useSubmit(p.onClose)
  return (
    <Sheet title={t('teamDlg.new')} onClose={p.onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        <Field label={t('teamDlg.name')}>
          <input
            value={name}
            required
            placeholder={t('teamDlg.nameHint')}
            onChange={(e) => setName(e.target.value)}
            className="ui-input touch"
          />
        </Field>
        <BotPicker members={p.members} ids={ids} onChange={setIds} />
        <Select
          large
          label={t('teamDlg.template')}
          value={workflow}
          onChange={(next) => setWorkflow(next)}
          options={TEAM_WORKFLOWS.map((w) => ({
            value: w,
            label: t(`teamDlg.wf.${w}`),
            sub: t(`teamDlg.wf.${w}.desc`),
          }))}
        />
        <Buttons
          ok={t('teamDlg.create')}
          disabled={!name.trim() || submit.busy}
          onOk={() => submit.run(p.onCreate({ name: name.trim(), color: 'purple', memberIds: ids, workflow }))}
          onCancel={p.onClose}
        />
      </div>
    </Sheet>
  )
}

/** One row that says who is picked. The list opens below it. */
function BotPicker({ members, ids, onChange }: { members: Member[]; ids: string[]; onChange(ids: string[]): void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const picked = members.filter((m) => ids.includes(m.id))
  if (!members.length)
    return (
      <span style={{ fontSize: 13, color: 'var(--muted)', wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>
        {t('teamDlg.noMembers')}
      </span>
    )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span className="ui-label">{t('teamDlg.members')}</span>
      <div className="phone-picker">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>
            {picked.length
              ? t('teamDlg.picked', { names: picked.map((m) => m.name).join(', '), count: picked.length })
              : t('teamDlg.pickBots')}
          </span>
          <ChevronDown size={14} />
        </button>
        {open &&
          members.map((m) => {
            const on = ids.includes(m.id)
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? ids.filter((x) => x !== m.id) : [...ids, m.id])}
              >
                <Avatar m={m} size={28} font={12} />
                <span>{memberLabel(m)}</span>
                {on && <span style={{ color: 'var(--green)' }}>✓</span>}
              </button>
            )
          })}
      </div>
    </div>
  )
}
