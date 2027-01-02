import { engineOf } from '../../agent/EngineMark.js'
import { useEffect } from 'react'
import { listenAssistantVoice } from '../../agent/assistant-voice.js'
import { RecentTabs } from '../RecentTabs.js'
import { type WorktreeRef } from '../../api/store.js'
import { RemoteDialog } from '../RemoteDialog.js'
import { NewWorktreeDialog } from '../../worktree/NewWorktreeDialog.js'
import { type AppModel } from './model.js'
import { lazyPanel } from '../../lazy-panel.js'

const SettingsDialog = lazyPanel(() => import('../../settings/SettingsDialog.js').then((m) => m.SettingsDialog))

/** Closes everything this group can open, so a render failure here does not block the next dialog. */
export function closeSettingsDialogs(model: AppModel) {
  model.changeSection()
  model.setAdding(false)
  model.setNewIn(undefined)
}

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
  } = model
  const hostId = hosts.find((h) => h.isLocal)?.id ?? ''
  const voice = window.pitter?.globalVoice
  useEffect(() => voice && listenAssistantVoice(voice, hostId, lang, store), [voice, store, hostId, lang])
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
          firstChat={localGuide(model)}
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
      {adding && who?.kind !== 'device' && (
        <RemoteDialog computersFirst local client={store.client} onClose={() => setAdding(false)} />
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

function localGuide({ hosts, who, trees, agentsAvailable, changeSection, store }: AppModel) {
  const host = hosts.find((h) => h.isLocal && h.localChat && h.state === 'connected')
  const open = window.pitter?.openLocalProject
  if (!host || !open || who?.kind === 'device' || window.pitter?.remote) return
  const available = agentsAvailable[host.id]
  return {
    hasFolder: !!trees[host.id]?.length,
    refresh: async () => {
      if (!store.client.recheckAgents) throw new Error()
      await store.client.recheckAgents(host.id)
    },
    checking: available === undefined,
    agents: (available ?? []).map((id) => engineOf(id).name),
    open: () => {
      changeSection()
      void open().catch(store.notify)
    },
  }
}
