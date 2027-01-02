import { DbConnectionUpdate, type DbConnection } from '@pitter/protocol'
import { useRef, useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Frame, Button, CloseButton } from '../worktree/Frame.js'

type Props = { store: PitterStore; db: DbConnection | null; close(): void }
function read(form: HTMLFormElement) {
  const values = new FormData(form)
  const value = (k: string) => String(values.get(k) ?? '')
  const secret = (k: string) => (values.has('forget-' + k) ? null : value(k) || undefined)
  return DbConnectionUpdate.parse({
    kind: 'db',
    engine: 'postgres',
    name: value('name'),
    host: value('host'),
    port: Number(value('port')),
    user: value('user'),
    database: value('database'),
    group: value('group') || undefined,
    color: value('color') || undefined,
    via: value('via') || undefined,
    ssl: value('ssl'),
    certificate: value('certificate').trim() || undefined,
    production: values.has('production'),
    readOnly: values.has('production') || values.has('readOnly'),
    secrets: { password: secret('password'), privateKey: secret('privateKey'), passphrase: secret('passphrase') },
  })
}

export function DbForm({ store, db, close }: Props) {
  const { t } = useI18n()
  const ssh = usePitter(store, (s) => s.ssh.connections)
  const form = useRef<HTMLFormElement>(null)
  const [color, setColor] = useState(db?.color ?? '')
  const [production, setProduction] = useState(db?.production ?? false)
  const [readOnly, setReadOnly] = useState(db?.readOnly ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const save = async () => {
    if (!form.current?.reportValidity() || busy) return
    setBusy(true)
    try {
      await store.client.database.save(read(form.current), db?.id)
      await store.loadDatabases()
      close()
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  const field = (key: 'name' | 'host' | 'database' | 'user' | 'group' | 'port') => (
    <label className="cn-field">
      {key === 'database' ? t('db.database') : t(`ssh.${key}`)}
      <input
        className="ui-input"
        name={key}
        required={key !== 'group'}
        type={key === 'port' ? 'number' : 'text'}
        defaultValue={db?.[key] ?? (key === 'port' ? 5432 : '')}
      />
    </label>
  )
  const secret = (k: 'password' | 'privateKey' | 'passphrase') => {
    const props = {
      name: k,
      className: 'ui-input',
      autoComplete: 'new-password',
      placeholder: db?.saved[k] ? t('ssh.savedPlaceholder') : '',
    }
    return (
      <div className="cn-field">
        <label className="cn-field">
          {t(`ssh.${k}`)}
          {k === 'privateKey' ? <textarea {...props} spellCheck={false} /> : <input {...props} type="password" />}
        </label>
        {db?.saved[k] && (
          <label className="cn-check">
            <input type="checkbox" name={'forget-' + k} />
            {t('ssh.forget')}
          </label>
        )}
      </div>
    )
  }
  return (
    <Frame
      phone={false}
      title={t(db ? 'ssh.edit' : 'db.new')}
      onClose={close}
      footer={
        <>
          <CloseButton phone={false} onClose={close} />
          <Button phone={false} disabled={busy} kind="primary" onClick={() => void save()}>
            {t('ssh.save')}
          </Button>
        </>
      }
    >
      <form
        autoComplete="off"
        className="cn-form db-form"
        ref={form}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label className="cn-field">
          {t('db.engine')}
          <select className="ui-input" disabled>
            <option>PostgreSQL</option>
          </select>
        </label>
        {field('name')}
        <div className="cn-pair">
          {field('host')}
          {field('port')}
        </div>
        {field('database')}
        {field('user')}
        {secret('password')}
        <span className="cn-hint">{t('ssh.auth.password.hint')}</span>
        <label className="cn-field">
          {t('ssh.via')}
          <select className="ui-input" name="via" defaultValue={db?.via}>
            <option value="">{t('ssh.viaNone')}</option>
            {ssh.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <span className="cn-hint">{t('db.tunnel')}</span>
        <label className="cn-field">
          TLS
          <select className="ui-input" name="ssl" defaultValue={db?.ssl ?? 'verify'}>
            <option value="verify">{t('db.verify')}</option>
            <option value="disable">{t('db.disable')}</option>
          </select>
        </label>
        <details>
          <summary>{t('db.client')}</summary>
          <label className="cn-field">
            {t('db.cert')}
            <textarea className="ui-input" name="certificate" spellCheck={false} defaultValue={db?.certificate} />
          </label>
          {secret('privateKey')}
          {secret('passphrase')}
        </details>
        <details open={!!(db?.group || db?.color)}>
          <summary>
            {t('ssh.group')} · {t('ssh.color')}
          </summary>
          <div className="cn-pair db-group">
            {field('group')}
            <div className="cn-field">
              <label htmlFor="db-color">{t('ssh.color')}</label>
              <div className="db-color">
                <input
                  type="color"
                  aria-label={t('settings.colorPicker')}
                  value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#336699'}
                  onChange={(e) => setColor(e.target.value)}
                />
                <input
                  id="db-color"
                  className="ui-input"
                  name="color"
                  placeholder="#336699"
                  pattern="#[0-9a-fA-F]{6}"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </div>
            </div>
          </div>
        </details>
        <label className="cn-check">
          <input
            type="checkbox"
            name="production"
            checked={production}
            onChange={(e) => {
              setProduction(e.target.checked)
              setReadOnly(true)
            }}
          />
          {t('ssh.production')}
        </label>
        <label className="cn-check">
          <input
            type="checkbox"
            name="readOnly"
            checked={readOnly}
            disabled={production}
            onChange={(e) => setReadOnly(e.target.checked)}
          />
          {t('db.readOnly')}
        </label>
        {error && (
          <span className="cn-error" role="alert">
            {t('db.saveError')}
          </span>
        )}
      </form>
    </Frame>
  )
}
