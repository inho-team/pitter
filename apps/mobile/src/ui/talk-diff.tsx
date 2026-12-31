import { chatDiff, patchPreview, type AgentItem } from '@pitter/protocol'
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { t } from '../i18n'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

function Patch({ text }: { text: string }) {
  const [full, setFull] = useState(false)
  const { lines, more } = useMemo(() => patchPreview(text, full), [text, full])
  const colors = useColors()
  return (
    <>
      <ScrollView horizontal>
        <View>
          {lines.map(({ text, tone }, index) => (
            <Text
              key={index}
              kind="code"
              selectable
              style={{
                backgroundColor: tone === 'add' ? colors.diffAdd : tone === 'remove' ? colors.diffDel : 'transparent',
              }}
            >
              {text}
            </Text>
          ))}
        </View>
      </ScrollView>
      {more && (
        <Pressable accessibilityRole="button" onPress={() => setFull(true)}>
          <Text kind="support">{t('talk.diffFull')}</Text>
        </Pressable>
      )}
    </>
  )
}

export function TalkDiff({ item }: { item: AgentItem }) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const { path, added, removed, text } = useMemo(() => chatDiff(item), [item])
  return (
    <View
      style={{ borderRadius: SIZES['radius.card'], backgroundColor: colors.card, paddingHorizontal: SIZES['space.3'] }}
    >
      <Pressable
        disabled={!text}
        accessibilityRole={text ? 'button' : 'text'}
        accessibilityState={text ? { expanded: open } : {}}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'], paddingVertical: SIZES['space.3'] }}
      >
        <Text kind="support" style={{ flex: 1 }}>
          {t('talk.diff', { path })}
        </Text>
        <Text kind="caption" color="done">
          +{added}
        </Text>
        <Text kind="caption" color="need">
          −{removed}
        </Text>
        {!!text && <Text color="muted">{open ? '⌄' : '›'}</Text>}
      </Pressable>
      {!!text && open && <Patch text={text} />}
    </View>
  )
}
