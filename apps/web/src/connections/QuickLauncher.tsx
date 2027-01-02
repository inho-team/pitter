import { QuickAddress } from '@pitter/protocol'
import { useState, useEffect } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { errorMessage } from '../api/api-failure.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { ActionButton } from '../theme/ActionButton.js'
import { TextInput } from '../theme/field.js'
import { useReturnFocus } from './use-return-focus.js'

export function parseQuick(text: string, user: string) {
  const match = /^(?:([^@:/\\\s]+)@)?(?:\[([a-fA-F0-9:]+)\]|([a-zA-Z0-9._-]+))(?::([0-9]{1,5}))?$/.exec(text.trim())
  if (!match) return
  return QuickAddress.safeParse({
    host: match[2] ?? match[3],
    port: Number(match[4] ?? 22),
    user: match[1] ?? user.trim(),
  }).data
}
export function QuickLauncher({ store }: { store: PitterStore }) {
  const mode = usePitter(store, (s) => s.ssh.quickMode)
  useEffect(() => {
    if (mode) return
    const open = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.repeat ||
        !e.altKey ||
        !e.shiftKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.code !== 'KeyQ' ||
        document.querySelector('[aria-modal="true"]')
      )
        return
      e.preventDefault()
      store.quickDialog('ssh')
    }
    window.addEventListener('keydown', open)
    return () => window.removeEventListener('keydown', open)
  }, [mode, store])
  return mode ? <Launcher store={store} mode={mode} /> : null
}
function Launcher({ store, mode }: { store: PitterStore; mode: 'ssh' | 'sftp' }) {
  const { t } = useI18n()
  useReturnFocus()
  const recent = usePitter(store, (s) => s.ssh.recent)
  const connections = usePitter(store, (s) => s.ssh.connections)
  const [input, write] = useState('')
  const [user, setUser] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const address = parseQuick(input, user)
  const production =
    address &&
    connections.some(
      (c) => c.production && c.host.toLowerCase() === address.host.toLowerCase() && c.port === address.port,
    )
  const close = () => {
    if (!busy) store.quickDialog()
  }
  const open = async () => {
    if (!address || busy) return
    setBusy(true)
    try {
      const id = await store.prepareQuick(address, mode)
      store.quickDialog()
      if (!id) return
      if (mode === 'sftp') store.openFilesTab(id)
      else {
        await store.openConnection(id)
        if (!store.get().ssh.terminals.some((x) => x.connectionId === id)) await store.removeConnection(id)
      }
    } catch (e) {
      if (!isDeclined(e)) setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <DialogFrame
      title={t('ssh.quick')}
      maxWidth={440}
      zIndex={layers.dialog}
      onClose={close}
      {...(error ? { alert: error } : {})}
      footer={
        <>
          <ActionButton disabled={busy} onClick={close}>
            {t('member.cancel')}
          </ActionButton>
          <ActionButton variant="primary" disabled={!address || busy} onClick={() => void open()}>
            {t('ssh.connect')}
          </ActionButton>
        </>
      }
    >
      <form
        className="ui-form"
        onSubmit={(e) => {
          e.preventDefault()
          void open()
        }}
      >
        <TextInput
          label={t('ssh.address')}
          value={input}
          onChange={write}
          maxLength={326}
          placeholder="user@server.example.com:22"
        />
        {!input.includes('@') && <TextInput label={t('ssh.user')} value={user} onChange={setUser} maxLength={64} />}
        {input && !parseQuick(input, 'user') && <span role="alert">{t('ssh.addressHelp')}</span>}
        {production && <span className="cn-prod">{t('ssh.production')}</span>}
        <div className="cn-choice">
          {(['ssh', 'sftp'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={mode === p} onClick={() => store.quickDialog(p)}>
              {p.toUpperCase()}
            </button>
          ))}
        </div>
        <button hidden type="submit" />
        {recent?.map((x) => {
          const line = x.user + '@' + (x.host.includes(':') ? '[' + x.host + ']' : x.host) + ':' + x.port
          return (
            <button
              type="button"
              key={x.protocol + line}
              className="row cn-name"
              onClick={() => {
                write(line)
                store.quickDialog(x.protocol)
              }}
            >
              {x.protocol.toUpperCase()} · {line}
            </button>
          )
        })}
      </form>
    </DialogFrame>
  )
}
