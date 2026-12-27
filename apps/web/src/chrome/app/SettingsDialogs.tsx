import { useEffect } from 'react'
import { listenGlobalVoice } from '../../voice/global-voice.js'
import { RecentTabs } from '../RecentTabs.js'
import { type WorktreeRef } from '../../api/store.js'
import { AddHostDialog } from '../AddHostDialog.js'
import { NewWorktreeDialog } from '../../worktree/NewWorktreeDialog.js'
import { type AppModel } from './model.js'
import { lazyPanel } from '../../lazy-panel.js'

const SettingsDialog = lazyPanel(() => import('../../settings/SettingsDialog.js').then((m) => m.SettingsDialog))

export function SettingsDialogs({ model }: { model: AppModel }) {
  const {
    store,
    version,
    who,
    lang,
    onLang,
    hosts,
    tabs,
    activeTabId,
    setOverview,
    usage,
    adding,
    setAdding,
    setRemoteOpen,
    pluginReview,
    settingsAt,
    changeSection,
    newIn,
    setNewIn,
    showMenu,
    opening,
    activateTab,
    members,
    floating,
    hasLocal,
    localName,
  } = model
  const hostId = hosts.find((h) => h.isLocal)?.id ?? ''
  const voice = window.pitter?.globalVoice
  useEffect(
    () => voice && listenGlobalVoice(voice, store.client.speech, hostId, lang, store),
    [voice, store, hostId, lang],
  )
  return (
    <>
      <RecentTabs
        tabs={tabs}
        active={activeTabId}
        members={members}
        mode={usage.settings.ctrlTabOrderMode}
        activate={(id) => {
          setOverview(false)
          activateTab(id)
        }}
      />
      {settingsAt && (
        <SettingsDialog
          floating={floating.settings}
          store={store}
          section={settingsAt}
          focusAgentMenu={model.focusAgentMenu}
          pluginReview={pluginReview}
          onSection={changeSection}
          onClose={() => changeSection()}
          local={who?.kind !== 'device'}
          version={version}
          hosts={hosts}
          lang={lang}
          onLang={(l) => onLang?.(l)}
          client={store.client}
          onPairing={() => {
            changeSection()
            setRemoteOpen(true)
          }}
          onConnectRemote={() => {
            changeSection()
            setAdding(true)
          }}
        />
      )}
      {adding && (
        <AddHostDialog
          hasLocal={hasLocal}
          onClose={() => setAdding(false)}
          onAdd={(name, code) => store.addHost(name, code)}
          onConnectLocal={() => store.addLocalHost(localName)}
        />
      )}
      {newIn && (
        <NewWorktreeDialog
          remote={who?.kind === 'device'}
          store={store}
          at={newIn}
          onClose={() => setNewIn(undefined)}
          onCreated={opening((ref: WorktreeRef) => {
            setNewIn(undefined)
            model.chooseLaunchSpace(ref)
            // 어떤 에이전트로 시작할지는 사용자가 고른다.
            showMenu()
          })}
        />
      )}
    </>
  )
}
