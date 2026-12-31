import {
  ANSWER_MAX_BYTES,
  answersReady,
  answerOf,
  answerText,
  emptyDraft,
  isInstant,
  pickOption,
  toAnswers,
  typeAnswer,
  type AgentAnswer,
  type AgentItem,
  type AgentQuestion,
  type AnswerDraft,
} from '@pitter/protocol'
import {
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  MessageCircleQuestionMark,
  Pencil,
} from 'lucide-react'
import './question.css'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { AnswerOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

function isQuestionKey(e: KeyboardEvent) {
  return (
    !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.repeat && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey
  )
}

/** An agent's question. Whether the device received the answer is shown only through the subscribed state (resolved). Redrawn when revision changes. */
type QuestionCardProps = {
  docked?: boolean
  item: AgentItem
  ask: NonNullable<AgentItem['ask']>
  mobile: boolean
  /** Disconnected from the device or server, so it cannot be answered. */
  disabled: boolean
  onAnswer(itemId: string, revision: number, answers: AgentAnswer[]): Promise<AnswerOutcome>
}

function useQuestionCard({ item, docked = false, ask, mobile, disabled, onAnswer }: QuestionCardProps) {
  const { t } = useI18n()
  const group = useId()
  const [drafts, setDrafts] = useState<Record<string, AnswerDraft>>(() =>
    Object.fromEntries(ask.questions.map((q) => [q.id, emptyDraft(q)])),
  )
  const [outcome, setOutcome] = useState<AnswerOutcome | 'sending' | 'tooLong'>()
  const busy = useRef(false)
  const pending = ask.state === 'pending'
  const locked = disabled || outcome === 'sending' || outcome === 'sent'

  const submit = async (from: Record<string, AnswerDraft>) => {
    const answers = toAnswers(ask.questions, from)
    if (answers.some((a) => new TextEncoder().encode(a.other).length > ANSWER_MAX_BYTES)) return setOutcome('tooLong')
    // Also blocks a second press before the state is redrawn.
    if (busy.current) return
    busy.current = true
    setOutcome('sending')
    const got = await onAnswer(item.id, item.revision, answers)
    busy.current = got === 'sent'
    setOutcome(got)
  }
  const ready = !locked && answersReady(ask.questions, drafts)
  // The full card only selects on press. A separate button sends, so a stray press never answers.
  const instant = !docked && isInstant(ask.questions)
  const [step, setStep] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const heading = useRef<HTMLDivElement>(null)
  const current = ask.questions[step]
  const last = !docked || step === ask.questions.length - 1
  const proceed = last ? ready : !locked && !!current && (current.skippable || !!answerOf(current, drafts[current.id]!))
  const go = (i: number) => {
    setStep(i)
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: 'nearest' })
  }
  const confirm = () => {
    if (!proceed) return
    if (last) void submit(drafts)
    else go(step + 1)
  }

  const pick = (q: AgentQuestion, id: string) => {
    const next = { ...drafts, [q.id]: pickOption(q, drafts[q.id]!, id) }
    setDrafts(next)
    if (instant) void submit(next)
  }
  const type = (q: AgentQuestion, typed: string) =>
    setDrafts({ ...drafts, [q.id]: typeAnswer(q, drafts[q.id]!, typed) })
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    confirm()
  }

  const note =
    outcome === 'unknown' || outcome === 'unsupported' || outcome === 'gone' || outcome === 'tooLong'
      ? t(`question.${outcome}`)
      : undefined

  return {
    docked,
    ask,
    mobile,
    t,
    group,
    drafts,
    outcome,
    pending,
    locked,
    ready,
    instant,
    step,
    collapsed,
    setCollapsed,
    heading,
    current,
    last,
    proceed,
    go,
    confirm,
    pick,
    type,
    onEnter,
    note,
  }
}

type QuestionCardModel = ReturnType<typeof useQuestionCard>

export function QuestionCard(props: QuestionCardProps) {
  const model = useQuestionCard(props)
  if (model.mobile && model.ask.state === 'resolved') {
    const answered = model.ask.questions.map((q) => answerText(q, model.ask.answers) || model.t('question.skipped'))
    return (
      <p className="ui-hint" style={{ overflowWrap: 'anywhere' }}>
        {model.t('agent.answered', { option: answered.join(' · ') })}
      </p>
    )
  }
  const { docked, mobile, outcome, pending, locked, collapsed, setCollapsed, heading, current, pick } = model
  return (
    <div
      data-item="question"
      className={docked ? 'question-surface' : undefined}
      data-mobile={mobile || undefined}
      aria-busy={outcome === 'sending' || undefined}
      onKeyDown={(e) => {
        if (!docked || !isQuestionKey(e)) return
        if (e.key === 'Escape' && !collapsed) {
          e.preventDefault()
          e.stopPropagation()
          setCollapsed(true)
          heading.current?.focus()
          return
        }
        if (
          collapsed ||
          locked ||
          !current ||
          (e.target instanceof HTMLInputElement && e.target.type === 'text') ||
          e.target instanceof HTMLTextAreaElement
        )
          return
        if (!/^[1-9]$/.test(e.key)) return
        const i = Number(e.key) - 1
        const option = current.options[i]
        if (option) {
          e.preventDefault()
          e.stopPropagation()
          e.currentTarget.querySelectorAll<HTMLInputElement>('.question-option input')[i]?.focus()
          if (!current.options.some((o) => o.preview)) pick(current, option.id)
        }
      }}
      style={
        docked
          ? undefined
          : {
              border: `1px solid ${pending ? 'var(--amberline)' : 'var(--line2)'}`,
              borderRadius: mobile ? 12 : 8,
              padding: mobile ? 12 : '12px 14px',
              background: pending ? 'var(--amberrow)' : 'var(--surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }
      }
    >
      {questionHeading(model)}
      {questions(model)}
      {questionFooter(model)}
    </div>
  )
}

function questionHeading(model: QuestionCardModel) {
  const { docked, ask, t, group, drafts, locked, step, collapsed, setCollapsed, heading, current, last, go } = model
  return (
    <>
      {docked && current && (
        <div className="question-heading" ref={heading} tabIndex={-1}>
          <MessageCircleQuestionMark aria-hidden size={14} />
          <div className="question-title" id={group + '-title'}>
            {current.text || current.header || t('agent.question')}
          </div>
          <div className="question-controls">
            {ask.questions.length > 1 && (
              <>
                {answerOf(current, drafts[current.id]!) && <Check aria-hidden size={12} />}
                <span>
                  {model.mobile && t('agent.question') + ' '}
                  {t('question.step', { n: step + 1, total: ask.questions.length })}
                </span>
                <button
                  type="button"
                  className="question-previous"
                  disabled={locked || step === 0}
                  aria-label={t('question.previous')}
                  onClick={() => go(step - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  disabled={locked || last}
                  aria-label={t('question.next')}
                  onClick={() => go(step + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={t(collapsed ? 'question.expand' : 'question.collapse')}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

function questions(model: QuestionCardModel) {
  const { docked, ask, mobile, t, group, drafts, pending, locked, step, collapsed, confirm, pick, type, onEnter } =
    model
  return (
    <>
      {!collapsed &&
        (docked ? ask.questions.slice(step, step + 1) : ask.questions).map((q) => (
          <div
            key={q.id}
            role="group"
            aria-labelledby={docked ? group + '-title' : `${group}-${q.id}`}
            style={{ display: 'flex', flexDirection: 'column', gap: docked ? 6 : 8, minWidth: 0 }}
          >
            {!docked && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>{q.header ?? t('agent.question')}</div>
                <div
                  id={`${group}-${q.id}`}
                  style={{ fontWeight: 600, color: 'var(--text)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                >
                  {q.text}
                </div>
                {pending && q.multi && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t('question.multi')}</div>}
              </div>
            )}
            {pending ? (
              <>
                {q.options.map((o, i) => (
                  <label
                    key={o.id}
                    className="question-option"
                    style={
                      docked ? undefined : { minHeight: mobile ? 44 : 32, padding: mobile ? '10px 12px' : '6px 10px' }
                    }
                  >
                    <input
                      type={q.multi ? 'checkbox' : 'radio'}
                      name={`${group}-${q.id}`}
                      checked={drafts[q.id]!.picked.includes(o.id)}
                      disabled={locked}
                      onKeyDown={(e) => {
                        if (!docked || e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
                        e.preventDefault()
                        if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
                        if (!q.multi && drafts[q.id]!.picked.includes(o.id)) confirm()
                        else pick(q, o.id)
                      }}
                      onChange={() => pick(q, o.id)}
                    />
                    {docked && (
                      <span aria-hidden className="question-number">
                        {drafts[q.id]!.picked.includes(o.id) ? <Check size={14} strokeWidth={3} /> : i + 1}
                      </span>
                    )}
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ color: 'var(--text)' }}>{o.label}</span>
                      {o.description && (
                        <span
                          className="question-description"
                          style={docked ? undefined : { display: 'block', fontSize: 13, color: 'var(--muted)' }}
                        >
                          {o.description}
                        </span>
                      )}
                      {o.preview && (
                        <pre className="mono" tabIndex={0}>
                          {o.preview}
                        </pre>
                      )}
                    </span>
                  </label>
                ))}
                {q.free && (
                  <div className={docked ? 'question-other' : undefined}>
                    {docked && <Pencil size={14} aria-hidden />}
                    <FreeText
                      label={t('question.other')}
                      free={q.free}
                      value={drafts[q.id]!.typed}
                      disabled={locked}
                      mobile={mobile}
                      onChange={(v) => type(q, v)}
                      onEnter={onEnter}
                    />
                  </div>
                )}
              </>
            ) : (
              ask.state === 'resolved' && (
                <div style={{ fontSize: 13, color: 'var(--muted)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {t('agent.answered', { option: answerText(q, ask.answers) || t('question.skipped') })}
                </div>
              )
            )}
          </div>
        ))}
    </>
  )
}

function questionFooter(model: QuestionCardModel) {
  const {
    docked,
    ask,
    mobile,
    t,
    outcome,
    pending,
    locked,
    ready,
    instant,
    step,
    collapsed,
    last,
    proceed,
    go,
    confirm,
    note,
  } = model
  return (
    <>
      {ask.state === 'cancelled' && (
        <div style={{ fontSize: 13, color: 'var(--muted)' }}>{t('question.cancelled')}</div>
      )}
      {pending && note && (
        <div role="alert" style={{ fontSize: 13, color: 'var(--redtext)' }}>
          {note}
        </div>
      )}
      {!collapsed && pending && !instant && (
        <div className={docked ? 'question-footer' : undefined} style={docked ? undefined : { display: 'contents' }}>
          {docked && step > 0 && (
            <button type="button" disabled={locked} onClick={() => go(step - 1)}>
              {t('question.back')}
            </button>
          )}
          <button
            type="button"
            disabled={!proceed}
            onClick={confirm}
            style={
              docked
                ? undefined
                : {
                    alignSelf: mobile ? 'stretch' : 'flex-start',
                    height: mobile ? 44 : 28,
                    padding: '0 12px',
                    borderRadius: mobile ? 12 : 8,
                    fontSize: mobile ? 14 : 13,
                    fontWeight: 500,
                    background: 'var(--accent-fill)',
                    color: 'var(--accent-on)',
                    opacity: ready ? 1 : 0.45,
                  }
            }
          >
            {t(
              outcome === 'sending' || outcome === 'sent'
                ? 'question.sending'
                : last
                  ? 'question.send'
                  : 'question.continue',
            )}
          </button>
        </div>
      )}
    </>
  )
}

function FreeText(p: {
  label: string
  free: NonNullable<AgentQuestion['free']>
  value: string
  disabled: boolean
  mobile: boolean
  onChange(value: string): void
  onEnter(e: KeyboardEvent): void
}) {
  const shared = {
    'aria-label': p.label,
    placeholder: p.free.placeholder ?? p.label,
    value: p.value,
    disabled: p.disabled,
    className: 'question-text',
    // iOS zooms the page when a field smaller than 16px is tapped.
    style: { fontSize: p.mobile ? 16 : 13, minHeight: p.mobile ? 44 : 32 },
  }
  return p.free.multiline ? (
    <textarea rows={3} {...shared} onChange={(e) => p.onChange(e.target.value)} />
  ) : (
    <input type="text" {...shared} onChange={(e) => p.onChange(e.target.value)} onKeyDown={p.onEnter} />
  )
}
