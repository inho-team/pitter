import { GitHubControls } from './github-context'
import { createContext, useContext, useReducer, useState, type ComponentType } from 'react'
import { Button as SystemButton, Linking, Platform, Switch, Text, TextInput, View } from 'react-native'
import Constants from 'expo-constants'
import * as Clipboard from 'expo-clipboard'
import type { HostSummary } from '@pitter/protocol'
import {
  type Log,
  reportForm,
  emptyForm,
  canOpen,
  reportContext,
  reportBody,
  reportPreview,
  titleLimit,
  descriptionLimit,
  markdownLimit,
  summary,
} from '@pitter/recovery'
import { t } from '../i18n'

const fallbackField = { color: '#161616', borderColor: '#888', borderWidth: 1, borderRadius: 8, padding: 10 }

const recoveryAppearance = {
  input: TextInput,
  colors: { strong: fallbackField.color, card: '#fff', muted: '#666' },
}

export const ReportHosts = createContext<HostSummary[] | undefined>(undefined)

type ButtonProps = { title: string; disabled?: boolean; onPress(): void }

/** The recovery screen keeps the system button, which works even when the app theme does not. */
export function BugReport({
  area,
  log,
  button: Button = SystemButton,
  appearance,
}: {
  area: 'settings' | 'root' | 'screen'
  log: Log
  button?: ComponentType<ButtonProps>
  appearance?: {
    input: typeof import('./controls').Input
    colors: Pick<import('./tokens').Palette, 'strong' | 'card' | 'muted'>
  }
}) {
  const { input: Input, colors } = appearance ?? recoveryAppearance
  const ink = { color: colors.strong }
  const fieldStyle = appearance ? undefined : fallbackField
  const renderAccount = useContext(GitHubControls)
  const hosts = useContext(ReportHosts)
  const [open, setOpen] = useState(false)
  const [form, dispatch] = useReducer(reportForm, emptyForm)
  const { title, text, editing, preview } = form
  function review() {
    const body = editing
      ? text
      : reportBody(text, reportContext(Constants.expoConfig?.version, Platform.OS, 'mobile', true, area, log, hosts))
    dispatch({ preview: reportPreview(title, body) })
  }
  if (!open) return <Button title={t('report.start')} onPress={() => setOpen(true)} />
  return (
    <View style={{ gap: 12, padding: 12, backgroundColor: colors.card, borderRadius: 10 }}>
      <Text style={{ ...ink, fontWeight: 'bold' }} accessibilityRole="header">
        {t('report.start')}
      </Text>
      {!preview ? (
        <>
          <Text style={ink}>{t('report.title')}</Text>
          <Input
            accessibilityLabel={t('report.title')}
            style={fieldStyle}
            autoComplete="off"
            spellCheck={false}
            autoCorrect={false}
            value={title}
            maxLength={titleLimit}
            onChangeText={(title) => dispatch({ title })}
          />
          <Text style={ink}>{t(editing ? 'report.markdown' : 'report.description')}</Text>
          <Input
            accessibilityLabel={t(editing ? 'report.markdown' : 'report.description')}
            style={{ ...fieldStyle, minHeight: 130, textAlignVertical: 'top' }}
            autoComplete="off"
            spellCheck={false}
            autoCorrect={false}
            multiline
            scrollEnabled={false}
            placeholder={t('report.hint')}
            placeholderTextColor={colors.muted}
            value={text}
            maxLength={editing ? markdownLimit : descriptionLimit}
            onChangeText={(text) => dispatch({ text })}
          />
          <Button title={t('report.preview')} disabled={!title.trim() || !text.trim()} onPress={review} />
        </>
      ) : (
        <>
          <Text selectable style={{ ...ink, fontWeight: 'bold' }}>
            {preview.title}
          </Text>
          <Text selectable style={ink}>
            {preview.body}
          </Text>
          <Text style={ink}>
            {t('report.masked')} {summary(preview.counts, t) || '0'}
          </Text>
          <Button title={t('report.edit')} onPress={() => dispatch('edit')} />
          <Text style={ink}>{t('report.warning')}</Text>
          <Text style={ink}>{t('report.attachment')}</Text>
          {preview.long && <Text style={ink}>{t('report.long')}</Text>}
          <Button
            title={t(form.copied === preview ? 'report.copied' : 'report.copy')}
            onPress={async () => {
              try {
                dispatch((await Clipboard.setStringAsync(preview.body)) ? { copied: preview } : 'failed')
              } catch {
                dispatch('failed')
              }
            }}
          />
          {form.failed && preview.long && (
            <Button onPress={() => dispatch({ copied: preview })} title={t('report.manual')} />
          )}
          <Text style={ink}>{t('report.consent')}</Text>
          <Switch
            accessibilityLabel={t('report.consent')}
            value={form.consent}
            onValueChange={() => dispatch('consent')}
          />
          <Button
            title={t('report.open')}
            disabled={!canOpen(form)}
            onPress={async () => {
              if (canOpen(form))
                try {
                  await Linking.openURL(preview.url)
                } catch {
                  dispatch('failed')
                }
            }}
          />
          {form.consent && renderAccount?.(preview)}
          {form.failed && (
            <Text style={ink} accessibilityRole="alert">
              {t('report.failed')}
            </Text>
          )}
        </>
      )}
      <Button
        title={t('report.cancel')}
        onPress={() => {
          dispatch('reset')
          setOpen(false)
        }}
      />
    </View>
  )
}
