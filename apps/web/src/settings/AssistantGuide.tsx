import {
  ConnectableAssistant,
  type AssistantAccess,
  type AssistantApprovalCode,
  type AssistantConnection,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { errorMessage } from '../api/api-failure.js'
import type { PitterClient } from '../api/client.js'
import { serverText, useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import './styles/assistant-guide.css'

export type AssistantProject = { id: string; hostId: string; worktreeId: string; label: string }
type Step = 'ready' | 'project' | 'message' | 'key' | 'signIn' | 'done'

/** Pickle and Muse ask for the key after they read the message. ChatGPT signs in on a web page instead. */
const STEPS = {
  pickle: ['ready', 'project', 'message', 'key', 'done'],
  muse: ['ready', 'project', 'message', 'key', 'done'],
  dots: ['ready', 'project', 'signIn', 'done'],
} as const satisfies Record<ConnectableAssistant, readonly Step[]>

type Props = {
  service: ConnectableAssistant
  /** Missing until the project step makes it. */
  connection: AssistantConnection | undefined
  access: AssistantAccess
  projects: AssistantProject[]
  /** The key, only while the page that made it is open. */
  secret: string | undefined
  api: PitterClient['assistants']
  busy: boolean
  error: string | undefined
  enable(on: boolean): void
  /** Resolves to whether the connection was made. */
  connect(project: AssistantProject): Promise<boolean>
  onClose(): void
}

/** Walks a person through connecting one assistant, up to its first request. */
export function AssistantGuide(props: Props) {
  const { t } = useI18n()
  const { service, connection, access, projects, busy } = props
  const steps: readonly Step[] = STEPS[service]
  const [step, setStep] = useState<Step>(() =>
    !access.enabled ? 'ready' : !connection ? 'project' : connection.lastUsedAt === null ? steps[2]! : 'done',
  )
  const [picked, setPicked] = useState<string>()
  const project = projects.find((p) => p.id === picked)
  const name = t(`assistants.service.${service}`)
  const linked = connection !== undefined && connection.lastUsedAt !== null
  // The project is fixed once connected, and the later steps need the connection.
  const reachable = (s: Step) =>
    s === 'ready' || (access.enabled && (s === 'project' ? !connection : connection !== undefined))
  const at = steps.indexOf(step)
  const previous = steps.slice(0, at).findLast(reachable)
  const next = steps.slice(at + 1).find(reachable)
  const go = async () => {
    if (step === 'project') {
      if (project && (await props.connect(project))) setStep(steps[2]!)
    } else if (step === 'done') props.onClose()
    else if (next) setStep(next)
  }
  return (
    <DialogFrame
      title={t('assistants.guide.title', { name })}
      maxWidth={780}
      zIndex={layers.modal}
      onClose={props.onClose}
      {...(props.error ? { alert: props.error } : {})}
      footer={
        <>
          {previous && (
            <ActionButton className="assistant-guide-back" onClick={() => setStep(previous)}>
              {t('assistants.guide.back')}
            </ActionButton>
          )}
          <ActionButton
            variant="primary"
            disabled={busy || (step === 'project' ? !project : step !== 'done' && !next)}
            onClick={() => void go()}
          >
            {step === 'project'
              ? t('assistants.guide.connect', { name })
              : t(step !== 'done' ? 'assistants.guide.next' : linked ? 'assistants.guide.finish' : 'add.close')}
          </ActionButton>
        </>
      }
    >
      <div className="assistant-guide">
        <ol>
          {steps.map((s, i) => {
            const done = s === 'done' ? linked : i < at
            return (
              <li key={s} data-done={done || undefined}>
                <button
                  type="button"
                  aria-current={s === step ? 'step' : undefined}
                  disabled={s !== step && !reachable(s)}
                  onClick={() => setStep(s)}
                >
                  <span aria-hidden="true">{done ? '✓' : i + 1}</span>
                  <span>{t(`assistants.step.${s}`)}</span>
                </button>
              </li>
            )
          })}
        </ol>
        <section aria-label={t(`assistants.step.${step}`)}>
          <StepBody {...props} step={step} picked={picked} pick={setPicked} linked={linked} name={name} />
        </section>
      </div>
    </DialogFrame>
  )
}

type BodyProps = Props & {
  step: Step
  picked: string | undefined
  pick(id: string): void
  linked: boolean
  name: string
}

function StepBody(props: BodyProps) {
  const { t } = useI18n()
  const { step, service, connection, access, name } = props
  if (step === 'ready') return <ReadyStep {...props} />
  if (step === 'project') return <ProjectStep {...props} />
  if (step === 'key') return <KeyStep {...props} />
  if (step === 'done') return <DoneStep {...props} />
  if (!access.address || !connection) return <AccessState access={access} />
  if (step === 'signIn' || service === 'dots')
    return (
      <>
        <h3>{t('assistants.guide.signIn')}</h3>
        <p className="ui-hint">{t('assistants.steps.dots')}</p>
        <SignInSetup address={access.address} connection={connection} api={props.api} />
      </>
    )
  return (
    <>
      <h3>{t('assistants.guide.message', { name })}</h3>
      <CopyText
        text={`${t(`assistants.message.${service}`)}\n\n${t('assistants.message.details', { address: access.address })}`}
        label={t('assistants.copyMessage')}
      />
      <AccessState access={access} />
    </>
  )
}

function ReadyStep({ access, busy, enable }: BodyProps) {
  const { t } = useI18n()
  return (
    <>
      <h3>{t('assistants.guide.ready')}</h3>
      <label className="assistant-guide-row">
        <span>
          {t('assistants.enable')}
          <small>{t('assistants.enableHint')}</small>
        </span>
        <input type="checkbox" checked={access.enabled} disabled={busy} onChange={(e) => enable(e.target.checked)} />
      </label>
      <p className="ui-hint">{t('assistants.guide.tailscale')}</p>
    </>
  )
}

function ProjectStep({ projects, picked, pick, name }: BodyProps) {
  const { t } = useI18n()
  return (
    <>
      <h3 id="assistant-guide-project">{t('assistants.guide.project', { name })}</h3>
      {projects.length ? (
        <div role="radiogroup" aria-labelledby="assistant-guide-project" className="assistant-guide-rows">
          {projects.map((p) => (
            <label key={p.id} className="assistant-guide-row">
              <input type="radio" name="assistant-project" checked={p.id === picked} onChange={() => pick(p.id)} />
              <span>{p.label}</span>
            </label>
          ))}
        </div>
      ) : (
        <p role="status">{t('assistants.guide.noProject')}</p>
      )}
      <p className="ui-hint">{t('assistants.guide.readOnly')}</p>
    </>
  )
}

function KeyStep({ service, secret, name }: BodyProps) {
  const { t } = useI18n()
  const how = service === 'muse' ? 'muse' : 'pickle'
  return (
    <>
      <h3>{t('assistants.guide.key', { name })}</h3>
      <div className="assistant-guide-key">
        <div>
          <ol>
            {t(`assistants.steps.${how}`)
              .split('\n')
              .map((line) => (
                <li key={line}>{line}</li>
              ))}
          </ol>
          {secret ? (
            <>
              <CopyText text={secret} label={t('assistants.copyKey')} masked />
              <p className="ui-hint">{t('assistants.keyOnce')}</p>
            </>
          ) : (
            <p className="ui-hint">{t('assistants.keyLost')}</p>
          )}
        </div>
        {how === 'pickle' && (
          <div className="assistant-guide-art" aria-hidden="true">
            <p>{t('assistants.art.ask')}</p>
            <div>
              <strong>PITTER_KEY</strong>
              <span>{t('assistants.art.paste')}</span>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function DoneStep({ service, connection, access, linked, name }: BodyProps) {
  const { t } = useI18n()
  if (!linked || !connection)
    return (
      <>
        <div role="status" className="assistant-guide-state">
          <strong>{t('assistants.guide.waiting', { name })}</strong>
          <span>{t('assistants.guide.waitingHint')}</span>
        </div>
        {!access.address && <AccessState access={access} />}
        <h3>{t('assistants.guide.slow')}</h3>
        <ul>
          {t(`assistants.check.${service}`)
            .split('\n')
            .map((line) => (
              <li key={line}>{line}</li>
            ))}
        </ul>
      </>
    )
  return (
    <>
      <div role="status" className="assistant-guide-state" data-linked>
        <strong>{t('assistants.connected', { name: connection.name })}</strong>
        <span>{t('assistants.guide.phone', { name })}</span>
      </div>
      <h3>{t('assistants.guide.try')}</h3>
      <CopyText text={t('assistants.try.start')} label={t('assistants.guide.copy')} />
      <CopyText text={t('assistants.try.check')} label={t('assistants.guide.copy')} />
    </>
  )
}

export function AccessState({ access: { enabled, address, problem, connections } }: { access: AssistantAccess }) {
  const { t } = useI18n()
  if (problem)
    return (
      <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
        {serverText(problem)}
      </p>
    )
  if (!enabled) return null
  return (
    <p role="status" className="ui-hint">
      {t(address ? 'assistants.open' : connections.length ? 'assistants.opening' : 'assistants.needsOne')}
    </p>
  )
}

/** Setup of an assistant that signs in on a web page, with a code that only this screen shows. */
function SignInSetup({
  address,
  connection,
  api,
}: {
  address: string
  connection: AssistantConnection
  api: PitterClient['assistants']
}) {
  const { t } = useI18n()
  const [shown, setShown] = useState<AssistantApprovalCode & { since: number | null }>()
  const [left, setLeft] = useState(0)
  const [error, setError] = useState<string>()
  const { id, name, lastUsedAt } = connection
  const used = shown && lastUsedAt !== shown.since
  useEffect(() => {
    if (!shown) return
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((shown.expiresAt - Date.now()) / 1000))), 1000)
    return () => clearInterval(timer)
  }, [shown])
  const get = async () => {
    setError(undefined)
    try {
      const made = await api.code(id)
      setLeft(Math.ceil((made.expiresAt - Date.now()) / 1000))
      setShown({ ...made, since: lastUsedAt })
    } catch (e) {
      if (!isDeclined(e)) setError(errorMessage(e))
    }
  }
  return (
    <>
      <CopyText text={`${address}/mcp`} label={t('assistants.copyAddress')} />
      {used ? (
        <p role="status" className="ui-hint">
          {t('assistants.connected', { name })}
        </p>
      ) : (
        shown &&
        (left > 0 ? (
          <>
            <p className="ui-hint">
              {t('assistants.codeHelp', { left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
            </p>
            <strong className="mono" style={{ fontSize: 22, letterSpacing: '0.1em', userSelect: 'all' }}>
              {shown.code}
            </strong>
          </>
        ) : (
          <p role="status" className="ui-hint">
            {t('assistants.codeExpired')}
          </p>
        ))
      )}
      <div>
        <ActionButton size="small" onClick={() => void get()}>
          {t(shown ? 'assistants.newCode' : 'assistants.getCode')}
        </ActionButton>
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--redtext)' }}>
          {error}
        </p>
      )}
    </>
  )
}

/** Text to paste elsewhere. A masked one shows itself only when it cannot be copied. */
function CopyText({ text, label, masked }: { text: string; label: string; masked?: boolean }) {
  const { t } = useI18n()
  const [result, setResult] = useState<'copied' | 'failed'>()
  const copy = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setResult('copied'),
        () => setResult('failed'),
      )
  return (
    <div className="assistant-guide-copy">
      <pre>{masked && result !== 'failed' ? '•'.repeat(24) : text}</pre>
      <ActionButton size="small" onClick={copy}>
        {result === 'copied' ? t('assistants.copied') : label}
      </ActionButton>
      {result === 'failed' && (
        <p role="alert" className="ui-hint">
          {t('assistants.copyFailed')}
        </p>
      )}
    </div>
  )
}
