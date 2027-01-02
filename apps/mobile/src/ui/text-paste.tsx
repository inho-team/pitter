import { pastePreview, restorePaste, textBudget, type TextPaste } from '@pitter/protocol'
import { useRef, useState } from 'react'
import { ScrollView, View, type TextInputProps } from 'react-native'
import { t } from '../i18n'
import { largeInsertion } from '../state/attach'
import { PickedList, useAttachments } from './attach'
import { Button } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

export function useMessageFiles(text: string, setText: (value: string) => void, busy: boolean) {
  const files = useAttachments()
  const selection = useRef<{ start: number; end: number }>(undefined)
  const [preview, setPreview] = useState<string>()
  const [denied, setDenied] = useState<string>()
  const { bytes, used, limit, warning, over } = textBudget(text)
  const input = (suggest: Pick<TextInputProps, 'selection' | 'onSelectionChange'>) => ({
    ...suggest,
    onSelectionChange: (event: Parameters<NonNullable<TextInputProps['onSelectionChange']>>[0]) => {
      selection.current = event.nativeEvent.selection
      suggest.onSelectionChange?.(event)
    },
    onChangeText: (next: string) => {
      if (busy) return
      setDenied(undefined)
      const paste = largeInsertion(text, next, selection.current)
      if (paste) files.addText(paste)
      else setText(next)
    },
  })
  function undo(key: string, paste: TextPaste) {
    const next = restorePaste(text, paste)
    if (textBudget(next).over) return setDenied(key)
    setText(next)
    files.remove(key)
    setDenied(undefined)
  }
  const list = (
    <>
      {bytes > 0 && (
        <Text style={{ marginHorizontal: 16, marginTop: 8 }} kind="caption" color={warning ? 'need' : 'muted'}>
          {over
            ? t('attach.overLimit', { limit })
            : [warning && t('attach.nearLimit'), t('attach.usage', { used, limit })].filter(Boolean).join(' ')}
        </Text>
      )}
      {over && (
        <Button
          disabled={busy}
          label={t('attach.asFile')}
          onPress={() => {
            if (files.addText({ text, at: 0 })) setText('')
          }}
        />
      )}
      {(files.picked.length > 0 || !!files.problem) && (
        <ScrollView style={{ maxHeight: 200, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          <PickedList
            files={files}
            disabled={busy}
            details={({ key, paste, size, name }) =>
              paste && (
                <View style={{ gap: SIZES['space.1'] }}>
                  <Text kind="caption">{t('attach.textFile', { size: Math.ceil(size! / 1024) })}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.1'] }}>
                    <Button
                      label={t('attach.previewText')}
                      accessibilityLabel={name + ' ' + t('attach.previewText')}
                      selected={preview === key}
                      onPress={() => setPreview(preview === key ? undefined : key)}
                    />
                    <Button
                      disabled={busy}
                      label={t('attach.restoreText')}
                      accessibilityLabel={name + ' ' + t('attach.restoreText')}
                      onPress={() => undo(key, paste)}
                    />
                  </View>
                  {denied === key && (
                    <Text kind="support" color="need" accessibilityRole="alert">
                      {t('attach.undoLimit', { limit })}
                    </Text>
                  )}
                  {preview === key && (
                    <Text kind="support" selectable>
                      {pastePreview(paste.text)}
                    </Text>
                  )}
                </View>
              )
            }
          />
        </ScrollView>
      )}
    </>
  )
  return { ...files, input, list, blocked: over || files.busy }
}

export function AttachmentButtons({ files, busy }: { files: ReturnType<typeof useMessageFiles>; busy: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
      <Button
        label={t('attach.photos')}
        accessibilityLabel={t('new.addPhotos')}
        disabled={files.busy || busy}
        onPress={files.addPhotos}
      />
      <Button
        label={t('attach.files')}
        accessibilityLabel={t('new.addFiles')}
        disabled={files.busy || busy}
        onPress={files.addFiles}
      />
    </View>
  )
}
