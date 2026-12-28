import type { AgentQueue, QueueAction } from '@pitter/protocol'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { t } from '../i18n'
import { moveAction } from '../state/talk'
import { IconButton } from './buttons'
import { Icon } from './icons'
import { Action, PendingActions } from './pending-actions'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export type QueueOutcome = 'done' | 'gone' | 'failed'

/** Messages the computer holds while the agent works. Editing and reordering show only when the computer supports them. */
export function Queue({
  queue,
  disabled,
  onChange,
  onOrphan,
}: {
  queue: AgentQueue
  disabled: boolean
  onChange(action: QueueAction): Promise<QueueOutcome>
  /** The message being edited was delivered in the meantime. */
  onOrphan(text: string): void
}) {
  const colors = useColors()
  const [editing, setEditing] = useState<{ id: string; version: string; text: string }>()
  const [saving, setSaving] = useState(false)
  const [folded, setFolded] = useState(false)
  if (!queue.messages.length) return null
  const save = async () => {
    if (!editing || saving) return
    setSaving(true)
    const { id, version, text } = editing
    const how = await onChange({ op: 'edit', messageId: id, version, text: text.trim() })
    setSaving(false)
    if (how === 'failed') return
    setEditing(undefined)
    if (how === 'gone') onOrphan(text.trim())
  }
  const { messages, paused } = queue
  const multiple = messages.length > 1
  const header = multiple || paused
  const collapsed = multiple && folded && !editing
  const title = t(paused ? 'talk.paused' : 'talk.queued') + ' · ' + messages.length
  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineSubtle }
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.lineControl,
        borderRadius: SIZES['radius.panel'],
      }}
    >
      {header && (
        <View style={row}>
          <Pressable
            accessibilityRole={multiple ? 'button' : 'text'}
            accessibilityLabel={title}
            accessibilityState={{ expanded: !collapsed }}
            disabled={!multiple || !!editing}
            onPress={() => setFolded(!collapsed)}
            style={[row, { flex: 1, paddingLeft: 14, gap: 6 }]}
          >
            <Text kind="support" color="strong" style={{ flexShrink: 1 }}>
              {title}
            </Text>
            {multiple && (
              <View style={{ transform: [{ rotate: collapsed ? '0deg' : '180deg' }] }}>
                <Icon name="down" size={14} color={colors.muted} />
              </View>
            )}
          </Pressable>
          {paused && (
            <Action label={t('talk.resume')} disabled={disabled} onPress={() => void onChange({ op: 'resume' })} />
          )}
        </View>
      )}
      {!collapsed && (
        <ScrollView style={{ maxHeight: 208, flexGrow: 0 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {messages.map((m, index) => {
            const up = queue.movable && moveAction(messages, m.id, -1)
            const down = queue.movable && moveAction(messages, m.id, 1)
            const mine = editing?.id === m.id ? editing : undefined
            return (
              <View key={m.id} style={header ? divider : undefined}>
                {mine ? (
                  <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
                    <TextInput
                      accessibilityLabel={t('talk.editLabel')}
                      multiline
                      textBreakStrategy="simple"
                      autoFocus
                      value={mine.text}
                      editable={!saving}
                      onChangeText={(text) => setEditing({ ...mine, text })}
                      style={{
                        minHeight: SIZES['size.touch'],
                        maxHeight: 120,
                        textAlignVertical: 'top',
                        color: colors.strong,
                        fontSize: 16,
                      }}
                    />
                    <View style={[row, { justifyContent: 'flex-end' }]}>
                      <Action label={t('talk.cancel')} disabled={saving} onPress={() => setEditing(undefined)} />
                      <Action
                        label={t('talk.save')}
                        disabled={saving || disabled || (!mine.text.trim() && !m.files?.length)}
                        onPress={() => void save()}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={row}>
                    <Preview message={m} single={!header} />
                    <IconButton
                      name="send"
                      label={t('talk.sendNow')}
                      disabled={disabled}
                      color={disabled ? colors.muted : colors.accentText}
                      onPress={() => void onChange({ op: 'send', messageId: m.id })}
                    />
                    <PendingActions
                      index={index}
                      text={summary(m)}
                      disabled={disabled}
                      edit={
                        m.editable && !editing
                          ? () => setEditing({ id: m.id, version: m.version, text: m.text })
                          : undefined
                      }
                      up={up ? () => void onChange(up) : undefined}
                      down={down ? () => void onChange(down) : undefined}
                      remove={() => void onChange({ op: 'remove', messageId: m.id })}
                    />
                  </View>
                )}
              </View>
            )
          })}
        </ScrollView>
      )}
    </View>
  )
}

const row = { flexDirection: 'row', alignItems: 'center', minHeight: SIZES['size.touch'] } as const
type Message = AgentQueue['messages'][number]
const summary = (m: Message) => [m.text, ...(m.files ?? [])].filter(Boolean).join(' · ')

function Preview({ message: m, single }: { message: Message; single: boolean }) {
  const colors = useColors()
  const [expanded, setExpanded] = useState(false)
  const failed = m.state === 'returned'
  const status = failed ? t('talk.returned') : m.held ? t('talk.held') : t('talk.queued')
  const text = summary(m)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status + ' · ' + text}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded(!expanded)}
      style={[row, { flex: 1, paddingLeft: 12, gap: 8 }]}
    >
      <Icon name={failed ? 'info' : 'running'} size={16} color={failed ? colors.need : colors.muted} />
      <View style={{ flex: 1, paddingVertical: 8, gap: 2 }}>
        {(single || failed || m.held) && (
          <Text kind="caption" color={failed ? 'need' : 'muted'}>
            {status}
          </Text>
        )}
        <Text kind="support" color="strong" numberOfLines={expanded ? 0 : 1} textBreakStrategy="simple">
          {expanded ? text : text.replace(/\s+/g, ' ')}
        </Text>
      </View>
    </Pressable>
  )
}
