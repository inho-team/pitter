import { DEFAULT_PERSONALITY, ENGINES, type Member, type Personality, type Team } from '@pitter/protocol'
import { useState } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { TextArea, TextInput } from '../theme/field.js'
import { FieldGroup } from '../theme/form.js'
import { Select } from '../theme/pick.js'
import { autoWrite } from './autowrite.js'
import type { MemberDraft } from './member-draft.js'
import { Chip, Seg } from './MemberParts.js'

type Edit = { d: MemberDraft; setD(d: MemberDraft): void }

/** Preset traits. The agent always receives the English name. */
const TRAITS: Record<string, MessageKey> = {
  Thorough: 'member.trait.thorough',
  'Test first': 'member.trait.testFirst',
  'Keeps docs updated': 'member.trait.docs',
  'Small commits': 'member.trait.commits',
}
/** One choice for most people. The separate switches stay under "Fine-tune". */
const PRESETS: Record<'default' | 'careful' | 'quick', Personality> = {
  default: DEFAULT_PERSONALITY,
  careful: {
    tone: 'polite',
    reporting: 'detailed',
    whenStuck: 'ask',
    workStyle: 15,
    traits: ['Thorough', 'Test first', 'Keeps docs updated'],
  },
  quick: { tone: 'casual', reporting: 'brief', whenStuck: 'autonomous', workStyle: 80, traits: ['Small commits'] },
}
type Preset = keyof typeof PRESETS
/** A new assistant starts without traits, which still counts as the default. */
const plain: Personality = { ...DEFAULT_PERSONALITY, workStyle: 50, traits: [] }
const presetOf = (p: Personality) =>
  (Object.keys(PRESETS) as Preset[]).find((key) => {
    const x = key === 'default' && !p.traits.length ? plain : PRESETS[key]
    return (
      x.tone === p.tone &&
      x.reporting === p.reporting &&
      x.whenStuck === p.whenStuck &&
      x.workStyle === p.workStyle &&
      [...x.traits].sort().join() === [...p.traits].sort().join()
    )
  })

export const ENGINE_SUB: Record<Member['engine'], string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  antigravity: 'Google',
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

export function NameFields({ d, setD }: Edit) {
  const { t } = useI18n()
  return (
    <div className="ui-pair">
      <TextInput
        label={t('member.name')}
        required
        value={d.name}
        maxLength={64}
        placeholder={t('member.nameHint')}
        onChange={(name) => setD({ ...d, name })}
      />
      <TextInput
        label={t('member.role')}
        value={d.role}
        maxLength={60}
        placeholder={t('member.roleHint')}
        onChange={(role) => setD({ ...d, role })}
      />
    </div>
  )
}

export function TeamField({ d, setD, teams }: Edit & { teams: Team[] }) {
  const { t } = useI18n()
  if (!teams.length) return null
  return (
    <FieldGroup label={t('member.teams')}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {teams.map((x) => (
          <Chip
            key={x.id}
            on={d.teamIds.includes(x.id)}
            onClick={() => setD({ ...d, teamIds: toggle(d.teamIds, x.id) })}
          >
            {x.name}
          </Chip>
        ))}
      </div>
    </FieldGroup>
  )
}

export function PersonalityField({ d, setD }: Edit) {
  const { t } = useI18n()
  const preset = presetOf(d.personality)
  return (
    <>
      <Select<Preset | 'custom'>
        label={t('member.personality')}
        value={preset ?? 'custom'}
        onChange={(key) => key !== 'custom' && setD({ ...d, personality: PRESETS[key] })}
        options={[
          ...(Object.keys(PRESETS) as Preset[]).map((key) => ({
            value: key,
            label: t(`member.preset.${key}`),
            sub: t(`member.preset.${key}.sub`),
          })),
          ...(preset ? [] : [{ value: 'custom' as const, label: t('member.preset.custom') }]),
        ]}
      />
      <details className="ui-more">
        <summary>{t('member.fineTune')}</summary>
        <PersonalityDetails d={d} setD={setD} />
      </details>
    </>
  )
}

function PersonalityDetails({ d, setD }: Edit) {
  const { t } = useI18n()
  const [custom, setCustom] = useState<string>()
  const p = d.personality
  const setP = (x: Partial<Personality>) => setD({ ...d, personality: { ...p, ...x } })
  return (
    <div className="ui-field" role="group" aria-label={t('member.fineTune')}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <Seg
          label={t('member.tone')}
          value={p.tone}
          options={[
            ['polite', t('member.tone.polite')],
            ['casual', t('member.tone.casual')],
          ]}
          onPick={(tone) => setP({ tone })}
        />
        <Seg
          label={t('member.reporting')}
          value={p.reporting}
          options={[
            ['brief', t('member.reporting.brief')],
            ['detailed', t('member.reporting.detailed')],
          ]}
          onPick={(reporting) => setP({ reporting })}
        />
        <Seg
          label={t('member.whenStuck')}
          value={p.whenStuck}
          options={[
            ['ask', t('member.whenStuck.ask')],
            ['autonomous', t('member.whenStuck.autonomous')],
          ]}
          onPick={(whenStuck) => setP({ whenStuck })}
        />
      </div>
      <label
        style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 28, fontSize: 13, color: 'var(--text4)' }}
      >
        <span>{t('member.workStyle.careful')}</span>
        <input
          type="range"
          aria-label={t('member.workStyle')}
          min={0}
          max={100}
          value={p.workStyle}
          onChange={(e) => setP({ workStyle: Number(e.target.value) })}
          style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }}
        />
        <span>{t('member.workStyle.bold')}</span>
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {[...new Set([...Object.keys(TRAITS), ...p.traits])].map((x) => (
          <Chip key={x} on={p.traits.includes(x)} onClick={() => setP({ traits: toggle(p.traits, x) })}>
            {TRAITS[x] ? t(TRAITS[x]) : x}
          </Chip>
        ))}
        {custom === undefined ? (
          <button
            onClick={() => setCustom('')}
            style={{
              height: 28,
              padding: '0 12px',
              borderRadius: 999,
              border: '1px dashed var(--line3)',
              color: 'var(--muted)',
              fontSize: 13,
            }}
          >
            {t('member.addTrait')}
          </button>
        ) : (
          <input
            className="ui-input"
            aria-label={t('member.addTrait')}
            autoFocus
            value={custom}
            maxLength={40}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && custom.trim()) {
                setP({ traits: [...new Set([...p.traits, custom.trim()])] })
                setCustom(undefined)
              }
              if (e.key === 'Escape') {
                // Do not close the dialog too.
                e.preventDefault()
                setCustom(undefined)
              }
            }}
            style={{ height: 28, width: 160, fontSize: 13, borderRadius: 999 }}
          />
        )}
      </div>
    </div>
  )
}

export function InstructionsField({ d, setD, teams, assistant }: Edit & { teams: Team[]; assistant: boolean }) {
  const { t } = useI18n()
  const [wrote, setWrote] = useState(false)
  const team = teams.find((x) => d.teamIds.includes(x.id))?.name ?? ''
  return (
    <TextArea
      label={t('member.instructions')}
      hint={t(assistant ? 'assistant.instructionsNote' : 'member.instructionsNote')}
      // The draft is written from a teammate's role, so it does not fit the assistant.
      aside={
        !assistant && (
          <button
            className="ui-btn small"
            title={t('member.autoWriteHint')}
            disabled={!d.name.trim()}
            onClick={() => {
              setD({ ...d, instructions: autoWrite(t, { name: d.name.trim(), role: d.role.trim(), team }) })
              setWrote(true)
            }}
          >
            {wrote ? t('member.rewrite') : t('member.autoWrite')}
          </button>
        )
      }
      rows={6}
      maxLength={8000}
      value={d.instructions}
      onChange={(instructions) => setD({ ...d, instructions })}
    />
  )
}

export function EngineFields({ d, setD, onConnect }: Edit & { onConnect(): void }) {
  const { t } = useI18n()
  return (
    <Select
      large
      label={t('member.engine')}
      value={d.engine}
      options={ENGINES.map((e) => ({
        value: e,
        label: t(`engine.${e}`),
        sub: ENGINE_SUB[e],
        icon: <EngineMark agent={e} size={24} />,
      }))}
      foot={{ label: t('member.connectEngine'), run: onConnect }}
      onChange={(engine) => {
        if (engine !== d.engine)
          setD({ ...d, engine, model: null, ...(d.effort === undefined ? {} : { effort: null }) })
      }}
    />
  )
}

export function ModelFields({ d, setD, assistant }: Edit & { assistant: boolean }) {
  const { t } = useI18n()
  return (
    <>
      <TextInput
        label={t('member.model')}
        value={d.model ?? ''}
        placeholder={t('member.modelHint')}
        onChange={(model) => setD({ ...d, model: model.trim() ? model : null })}
      />
      {assistant && d.engine !== 'antigravity' && (
        <TextInput
          label={t('assistant.effort')}
          value={d.effort ?? ''}
          maxLength={40}
          placeholder={t('assistant.effortHint')}
          onChange={(effort) => setD({ ...d, effort: effort.trim() || null })}
        />
      )}
    </>
  )
}
