import { useState, useEffect } from 'react'
import type { DebugReply, DebugProfile } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import type { RunProps, Start } from './debug-types.js'
import { RunDetail } from './RunDetail.js'

export function ProjectRuns(props: RunProps) {
  const { active, project, debug } = props
  const { t } = useI18n()
  const [list, setList] = useState<DebugReply>()
  const [id, pick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [refresh, reload] = useState(0)
  useEffect(() => {
    if (!active || busy) return
    let stale = false
    debug({ op: 'list', project }).then(
      (result) => {
        if (!stale) setList(result)
      },
      () => {
        if (!stale) setError(true)
      },
    )
    return () => {
      stale = true
    }
  }, [active, busy, project, debug, refresh])
  const runs = list?.runs ?? []
  const profiles = list?.profiles ?? []
  const selected = runs.find((r) => r.id === id) ?? runs[0]
  const start: Start = async (profile, breakpoint, parent) => {
    setBusy(true)
    setError(false)
    try {
      if (parent) {
        const latest = await debug({ op: 'list', project })
        const updated = latest.profiles?.find((p) => p.id === profile.id)
        if (!updated) throw new Error()
        profile = updated
      }
      const { run } = await debug({
        op: 'start',
        project,
        profile: profile.id,
        digest: profile.digest,
        ...(breakpoint ? { breakpoint } : {}),
        ...(parent ? { parent } : {}),
      })
      if (!run) throw new Error()
      pick(run.id)
      reload((n) => n + 1)
      setList((old) => ({ ...old, runs: [run, ...(old?.runs ?? [])] }))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="log-bar">
        <button
          className="ui-btn small"
          disabled={busy}
          onClick={() => {
            setError(false)
            reload((n) => n + 1)
          }}
        >
          {t('debug.refresh')}
        </button>
        {profiles.length ? <Launch profiles={profiles} start={start} busy={busy} /> : list && t('debug.noProfiles')}
        {busy && t('debug.wait')}
      </div>
      {error && (
        <div className="log-error" role="alert">
          {t('debug.failed')}
        </div>
      )}
      {selected && (
        <RunDetail
          key={selected.id}
          {...props}
          initial={selected}
          runs={runs}
          pick={pick}
          start={start}
          profiles={profiles}
          busy={busy}
          refresh={refresh}
        />
      )}
    </>
  )
}

function Launch({ profiles, start, busy }: { profiles: DebugProfile[]; start: Start; busy: boolean }) {
  const { t } = useI18n()
  const [id, pick] = useState('')
  const profile = profiles.find((p) => p.id === id) ?? profiles[0]!
  return (
    <>
      <select
        className="ui-input small inline"
        aria-label={t('debug.profile')}
        value={profile.id}
        onChange={(e) => pick(e.target.value)}
      >
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
      {profile.command && <code>{profile.command}</code>}
      <Breakpoint profile={profile} key={profile.id} start={start} busy={busy} />
    </>
  )
}

function Breakpoint({ profile, start, busy }: { profile: DebugProfile; start: Start; busy: boolean }) {
  const { t } = useI18n()
  const [file, setFile] = useState(profile.program)
  const [line, setLine] = useState('')
  const valid = !line || (file.trim() && Number.isInteger(+line) && +line > 0 && +line <= 10000000)
  return (
    <>
      {profile.kind !== 'script' && (
        <>
          <input
            className="ui-input small inline"
            aria-label={t('debug.file')}
            value={file}
            onChange={(e) => setFile(e.target.value)}
          />
          <input
            type="number"
            className="ui-input small inline"
            min={1}
            max={10000000}
            placeholder={t('debug.line')}
            aria-label={t('debug.line')}
            value={line}
            onChange={(e) => setLine(e.target.value)}
          />
        </>
      )}
      <button
        className="ui-btn small primary"
        disabled={busy || !valid}
        onClick={() => start(profile, line ? { file: file.trim(), line: +line } : undefined)}
      >
        {t(line ? 'debug.debug' : 'debug.run')}
      </button>
    </>
  )
}
