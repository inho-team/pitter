import { useState } from 'react'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { AskSheet } from './ask-sheet'
import { Button, IconButton } from './parts'

export function MuteButton({
  scope,
  hostId,
  id,
  labeled,
}: {
  labeled?: boolean
  scope: 'worktree' | 'session'
  hostId: string
  id: string
}) {
  const { live, phase } = useConnection()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const title = t(`mute.${scope}`)
  const offline = phase.kind !== 'connected'
  return (
    <>
      {labeled ? (
        <Button label={title} disabled={offline} onPress={() => setOpen(true)} />
      ) : (
        <IconButton name="bell" label={title} disabled={offline} onPress={() => setOpen(true)} />
      )}
      {open && (
        <AskSheet title={title} onClose={close} actions={<Button label={t('common.close')} onPress={close} />}>
          {(['always', 'hour', 'off'] as const).map((duration) => (
            <Button
              key={duration}
              label={t(`mute.${duration}`)}
              disabled={offline}
              onPress={() => {
                if (live.post({ v: 1, type: 'attention.mute', scope, hostId, id, duration })) close()
              }}
            />
          ))}
        </AskSheet>
      )}
    </>
  )
}
