import { ASSISTANT_ID } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { t } from '../i18n'
import { AskSheet } from './ask-sheet'
import { useGo } from './columns'
import { useDmHref } from './dm'
import { haptics } from './haptics'
import { Icon } from './icons'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { PRESS, SIZES } from './tokens'

type Target = { kind: 'room' | 'bot' | 'team'; id: string; name: string }
type Action = { label: string; run(): void; danger?: boolean; say?: string }

function Options({ title, items, close }: { title: string; items: Action[]; close(): void }) {
  return (
    <AskSheet title={title} onClose={close} actions={<Button label={t('common.close')} onPress={close} />}>
      {items.map(({ label, run, danger, say }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={say ?? `${title} ${label}`}
          onPress={() => {
            close()
            run()
          }}
          style={({ pressed }) => ({
            minHeight: SIZES['size.touch'],
            justifyContent: 'center',
            opacity: pressed ? PRESS.button.opacity : 1,
          })}
        >
          <Text color={danger ? 'need' : 'strong'}>{label}</Text>
        </Pressable>
      ))}
    </AskSheet>
  )
}

function TargetOptions({ target, close }: { target: Target; close(): void }) {
  const { kind, id, name } = target
  const go = useGo()
  const dm = useDmHref()(id)
  const editRoom = () => router.push({ pathname: '/new-room', params: { id } })
  const editBot = () => router.push({ pathname: '/bot/[id]', params: { id } })
  const editTeam = () => router.push({ pathname: '/team/[id]', params: { id } })
  const items: Action[] = []
  if (kind === 'room') {
    items.push({ label: t('room.settings'), run: editRoom }, { label: t('menu.members'), run: editRoom })
  } else if (kind === 'team') {
    items.push(
      { label: t('team.edit'), run: editTeam },
      { label: t('menu.members'), run: editTeam },
      {
        label: t('team.remove'),
        danger: true,
        run: () => router.push({ pathname: '/team/[id]', params: { id, remove: '1' } }),
      },
    )
  } else {
    items.push(
      { label: t('bot.edit'), run: editBot },
      { label: t('menu.teams'), run: editBot },
      { label: t('menu.chat'), run: () => (dm ? go(dm) : router.push({ pathname: '/new', params: { member: id } })) },
      {
        label: t('bot.removeBot'),
        danger: true,
        run: () => router.push({ pathname: '/bot/[id]', params: { id, remove: '1' } }),
      },
    )
  }
  return <Options title={name} items={items} close={close} />
}

const hit = {
  minWidth: SIZES['size.touch'],
  minHeight: SIZES['size.touch'],
  alignItems: 'center',
  justifyContent: 'center',
} as const
export function AddPeople({ disabled }: { disabled: boolean }) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('menu.add')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({ ...hit, opacity: disabled ? 0.5 : pressed ? PRESS.button.opacity : 1 })}
      >
        <Icon name="plus" size={24} color={colors.headOn} />
      </Pressable>
      {open && !disabled && (
        <Options
          title={t('menu.add')}
          close={() => setOpen(false)}
          items={[
            {
              label: t('team.new'),
              say: t('menu.addTeam'),
              run: () => router.push({ pathname: '/team/[id]', params: { id: 'new' } }),
            },
            {
              label: t('bot.new'),
              say: t('menu.addBot'),
              run: () => router.push({ pathname: '/bot/[id]', params: { id: 'new' } }),
            },
          ]}
        />
      )}
    </>
  )
}

export function RowActions({
  target,
  children,
}: {
  target: Target | undefined
  children: (props: { onLongPress?: () => void; delayLongPress?: number }) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  if (!target) return children({})
  // The assistant has only its settings, so open them without a menu.
  const single = target.kind === 'bot' && target.id === ASSISTANT_ID
  const show = () => {
    haptics.select()
    if (single) router.push({ pathname: '/bot/[id]', params: { id: target.id } })
    else setOpen(true)
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>{children({ onLongPress: show, delayLongPress: 450 })}</View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={single ? t('bot.editAssistant') : t('menu.more', { name: target.name })}
        onPress={show}
        style={({ pressed }) => ({ ...hit, opacity: pressed ? PRESS.button.opacity : 1 })}
      >
        <Icon name={single ? 'settings' : 'more'} size={22} color={colors.muted} />
      </Pressable>
      {open && <TargetOptions target={target} close={() => setOpen(false)} />}
    </View>
  )
}
