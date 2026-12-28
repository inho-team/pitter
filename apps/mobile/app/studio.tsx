import { useEffect, useState } from 'react'
import { WebView } from 'react-native-webview'
import { call, type Credentials } from '../src/connection/api'
import { useConnection } from '../src/connection/provider'
import { lang, t } from '../src/i18n'
import { Button, Note, Screen, Waiting } from '../src/ui/parts'

export default function Studio() {
  const { session } = useConnection()
  if (session.kind !== 'paired') return null
  return <Editor key={session.credentials.origin} c={session.credentials} />
}
function Editor({ c }: { c: Credentials }) {
  const [attempt, retry] = useState(0)
  const [ticket, setTicket] = useState<string>()
  const uri = c.origin + '/studio?lang=' + lang
  useEffect(() => {
    const abort = new AbortController()
    void call(fetch, c.origin, '/api/v1/video/studio-ticket', {
      method: 'POST',
      token: c.token,
      signal: abort.signal,
    }).then(
      (result) => {
        const value = (result as { ticket?: string })?.ticket
        if (!abort.signal.aborted) setTicket(value && /^[a-f0-9]{64}$/.test(value) ? value : '')
      },
      () => {
        if (!abort.signal.aborted) setTicket('')
      },
    )
    return () => abort.abort()
  }, [attempt, c.origin, c.token])
  return (
    <Screen
      fill
      wide
      back
      linked
      title={t('studio.title')}
      action={
        <Button
          label={t('visual.refresh')}
          disabled={ticket === undefined}
          onPress={() => {
            setTicket(undefined)
            retry((n) => n + 1)
          }}
        />
      }
    >
      {ticket === undefined ? (
        <Waiting />
      ) : !ticket ? (
        <Note>{t('studio.failed')}</Note>
      ) : (
        <WebView
          source={{ uri, headers: { 'X-Pitter-Studio': ticket } }}
          incognito
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          allowFileAccess={false}
          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={false}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={({ url, isTopFrame }) =>
            url === uri || (isTopFrame === false && url === 'about:srcdoc')
          }
          onError={() => setTicket('')}
          onHttpError={({ nativeEvent: e }) => {
            if (e.url === uri || e.statusCode === 401) setTicket('')
          }}
          onContentProcessDidTerminate={() => setTicket('')}
          onRenderProcessGone={() => setTicket('')}
        />
      )}
    </Screen>
  )
}
