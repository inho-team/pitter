import { useState } from 'react'
import { Alert, Platform, View } from 'react-native'
import { AskSheet } from './ask-sheet'
import { Button } from './buttons'
import { Text } from './theme'
import { SIZES } from './tokens'

type Ask = { title: string; body?: string; cancel: string; confirm: string; run(): void }

/**
 * Asks before something that cannot be undone. Android draws every dialog button in one color, so a sheet with a red
 * button asks there. iOS already shows the action in red. Render `sheet` on the screen that asks.
 */
export function useAskDanger() {
  const [open, setOpen] = useState<Ask>()
  const ask = (next: Ask) => {
    if (Platform.OS !== 'ios') return setOpen(next)
    Alert.alert(next.title, next.body, [
      { text: next.cancel, style: 'cancel' },
      { text: next.confirm, style: 'destructive', onPress: next.run },
    ])
  }
  const close = () => setOpen(undefined)
  const sheet = open && (
    <AskSheet
      title={open.title}
      onClose={close}
      actions={
        <View style={{ gap: SIZES['space.2'] }}>
          <Button
            kind="danger"
            label={open.confirm}
            onPress={() => {
              close()
              open.run()
            }}
          />
          <Button kind="text" label={open.cancel} onPress={close} />
        </View>
      }
    >
      {!!open.body && <Text color="muted">{open.body}</Text>}
    </AskSheet>
  )
  return { ask, sheet }
}
