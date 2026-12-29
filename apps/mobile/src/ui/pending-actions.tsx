import { toolSurface } from './controls'
import { useState } from 'react'
import { Pressable } from 'react-native'
import { t } from '../i18n'
import { IconButton } from './buttons'
import { Sheet } from './sheet'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export function PendingActions({
  index,
  text,
  disabled = false,
  edit,
  remove,
  retry,
  up,
  down,
}: {
  index: number
  text: string
  disabled?: boolean
  edit?: (() => void) | undefined
  remove: () => void
  retry?: (() => void) | undefined
  up?: (() => void) | undefined
  down?: (() => void) | undefined
}) {
  const [open, setOpen] = useState(false)
  const choose = (action: () => void) => () => {
    setOpen(false)
    action()
  }
  return (
    <>
      <IconButton name="more" label={t('talk.queueActions', { n: index + 1 })} onPress={() => setOpen(true)} />
      {open && (
        <Sheet
          visible
          title={t('talk.messageActions')}
          detents={['content-fit', 'large']}
          onClose={() => setOpen(false)}
        >
          <Text kind="support" color="muted" numberOfLines={3}>
            {text}
          </Text>
          {retry && <Action label={t('outbox.retry')} disabled={disabled} onPress={choose(retry)} />}
          {edit && <Action label={t('talk.edit')} disabled={disabled} onPress={choose(edit)} />}
          {up && <Action label={t('talk.up')} disabled={disabled} onPress={choose(up)} />}
          {down && <Action label={t('talk.down')} disabled={disabled} onPress={choose(down)} />}
          <Action danger label={t('talk.remove')} disabled={disabled} onPress={choose(remove)} />
        </Sheet>
      )}
    </>
  )
}
export function Action({
  label,
  disabled,
  onPress,
  danger = false,
}: {
  label: string
  disabled: boolean
  onPress(): void
  danger?: boolean
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...toolSurface(colors, pressed, disabled),
        paddingHorizontal: SIZES['space.3'],
      })}
    >
      <Text kind="support" color={danger ? 'need' : 'accentText'}>
        {label}
      </Text>
    </Pressable>
  )
}
