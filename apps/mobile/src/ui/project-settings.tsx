import { editProjectDefault, projectChoices, projectTextFields } from '@pitter/app-core/project-form'
import { ProjectDefaults, UNLOCK_HEADER, type ProjectCatalog, type ProjectSettings } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useAskDanger } from './ask-danger'
import { View } from 'react-native'
import { call, RequestFailed, type Credentials } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { Choice, Field } from './field'
import { PinForm } from './knowledge-parts'
import { Button, Card, Note, SectionTitle } from './parts'
import { SIZES } from './tokens'

const gap = SIZES['space.3']
export function ProjectSettingsCard() {
  const { live, session } = useConnection()
  const [open, show] = useState(false)
  if (session.kind !== 'paired') return null
  const host = open && live.hosts.find((h) => h.isLocal && h.state === 'connected')
  return (
    <>
      <Button label={t('projectHub.title')} onPress={() => show(!open)} />
      {open &&
        (host ? (
          <Hub key={host.id} host={host.id} credentials={session.credentials} close={() => show(false)} />
        ) : (
          <Note>{t('projectHub.load')}</Note>
        ))}
    </>
  )
}

function Hub({ host, credentials, close }: { host: string; credentials: Credentials; close(): void }) {
  const [catalog, setCatalog] = useState<ProjectCatalog>()
  const [selected, select] = useState('')
  const [folder, setFolder] = useState('')
  const [locked, lock] = useState(false)
  const [busy, wait] = useState(false)
  const [adding, add] = useState(false)
  const [message, note] = useState('')
  const [attempt, reload] = useState(0)
  const danger = useAskDanger()
  const path = '/api/v1/hosts/' + encodeURIComponent(host) + '/project-hub'
  const project = catalog?.projects.find((p) => p.id === selected)
  const endpoint = path + '/' + encodeURIComponent(selected)
  function failure(e: unknown) {
    if (e instanceof RequestFailed && e.code === 'locked') lock(true)
    else note(t('projectHub.failed'))
  }
  useEffect(() => {
    let live = true
    if (locked) return
    send(credentials, path).then(
      (result) => {
        if (live) setCatalog(result as ProjectCatalog)
      },
      (e) => {
        if (!live) return
        if (e instanceof RequestFailed && e.code === 'locked') lock(true)
        else note(t('projectHub.load'))
      },
    )
    return () => {
      live = false
    }
  }, [credentials, path, locked, attempt])
  async function update(method: 'POST' | 'DELETE') {
    wait(true)
    note('')
    try {
      const adding = method === 'POST'
      add(adding)
      const result = (await send(
        credentials,
        adding ? path : endpoint,
        method,
        adding ? { path: folder } : undefined,
      )) as { id: string }
      select(adding ? result.id : '')
      setFolder('')
      setCatalog(undefined)
      reload((n) => n + 1)
    } catch (e) {
      failure(e)
    } finally {
      wait(false)
      add(false)
    }
  }
  if (locked) return <PinForm onOpen={() => lock(false)} onCancel={close} />
  return (
    <View style={{ gap }}>
      {message && <Note>{message}</Note>}
      <Button
        disabled={busy}
        label={t('projectHub.retry')}
        onPress={() => {
          note('')
          reload((n) => n + 1)
        }}
      />
      {catalog?.canRegister && (
        <>
          <Field
            label={t('projectHub.path')}
            value={folder}
            onChangeText={setFolder}
            autoCapitalize="none"
            editable={!busy}
          />
          <Button
            label={t('projectHub.register')}
            disabled={busy || !folder.trim()}
            onPress={() => void update('POST')}
          />
          {adding && <Note>{t('projectHub.approve')}</Note>}
        </>
      )}
      {catalog && !catalog.projects.length && <Note>{t('projectHub.empty')}</Note>}
      {catalog && (
        <Card>
          {catalog.projects.map((item, i) => (
            <Choice
              first={!i}
              key={item.id}
              label={item.name}
              on={selected === item.id}
              disabled={busy}
              onPress={() => select(item.id)}
            />
          ))}
        </Card>
      )}
      {catalog && project && (
        <>
          <Editor
            key={endpoint + ':' + attempt}
            {...{ catalog, credentials, endpoint, selected, busy, wait }}
            onLocked={lock}
          />
          <Button
            disabled={busy}
            label={t('projectHub.remove')}
            onPress={() =>
              danger.ask({
                title: project.name,
                body: t('projectHub.confirm'),
                cancel: t('projectHub.cancel'),
                confirm: t('projectHub.remove'),
                run: () => void update('DELETE'),
              })
            }
          />
          {danger.sheet}
        </>
      )}
    </View>
  )
}

function send(c: Credentials, path: string, method = 'GET', body?: unknown) {
  const token = unlock.token()
  return call(fetch, c, path, { method, body, headers: token ? { [UNLOCK_HEADER]: token } : {}, timeoutMs: 120000 })
}

function Editor({
  catalog,
  credentials,
  endpoint,
  selected,
  busy,
  wait,
  onLocked,
}: {
  catalog: ProjectCatalog
  credentials: Credentials
  endpoint: string
  selected: string
  busy: boolean
  wait(value: boolean): void
  onLocked(value: boolean): void
}) {
  const [draft, set] = useState<ProjectDefaults>()
  const [message, note] = useState('')
  useEffect(() => {
    let live = true
    send(credentials, endpoint)
      .then((value) => {
        if (live) set(ProjectDefaults.parse((value as ProjectSettings).defaults))
      })
      .catch((e) => {
        if (!live) return
        if (e instanceof RequestFailed && e.code === 'locked') onLocked(true)
        else note(t('projectHub.load'))
      })
    return () => {
      live = false
    }
  }, [credentials, endpoint, onLocked])
  async function save(values: ProjectDefaults) {
    wait(true)
    try {
      set(ProjectDefaults.parse(await send(credentials, endpoint, 'PUT', values)))
      note(t('projectHub.saved'))
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'locked') onLocked(true)
      else note(t('projectHub.failed'))
    } finally {
      wait(false)
    }
  }
  function change(key: keyof ProjectDefaults, value: string) {
    note('')
    set(editProjectDefault(draft ?? {}, key, value))
  }
  return (
    <>
      <SectionTitle>{t('projectHub.defaults')}</SectionTitle>
      {draft && (
        <>
          {projectChoices(catalog, selected, draft, (key) => t(`projectHub.${key}`)).map(({ field, options }) => (
            <View key={field}>
              <SectionTitle>{t(`projectHub.${field}`)}</SectionTitle>
              <Card>
                {[{ id: '', name: t('projectHub.inherit') }, ...options].map(({ id, name }, index) => (
                  <Choice
                    key={id}
                    label={name}
                    first={!index}
                    disabled={busy}
                    on={(draft[field] ?? '') === id}
                    onPress={() => change(field, id)}
                  />
                ))}
              </Card>
            </View>
          ))}
          {projectTextFields.map((key) => (
            <Field
              key={key}
              editable={!busy}
              label={t(`projectHub.${key}`)}
              multiline={key === 'instructions'}
              value={String(draft[key] ?? '')}
              onChangeText={(value) => change(key, value)}
            />
          ))}
          <Button
            disabled={busy || !ProjectDefaults.safeParse(draft).success}
            label={t('projectHub.save')}
            onPress={() => void save(draft)}
          />
        </>
      )}
      {message && <Note>{message}</Note>}
      {(draft || message) && <Button disabled={busy} label={t('projectHub.reset')} onPress={() => void save({})} />}
    </>
  )
}
