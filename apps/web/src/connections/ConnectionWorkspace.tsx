import { useState, type ReactNode } from 'react'
import { shownPane, type FilesTab, type TerminalTab, type PitterStore } from '../api/store.js'
import { connectionIdOf, isSshHost, sshHostOf } from '../api/terminal-id.js'
import { PanelTabs } from '../chrome/PanelTabs.js'
import { useI18n } from '../i18n/index.js'
import './connections.css'

export function ConnectionWorkspace({
  store,
  tab,
  children,
  renderFiles,
}: {
  store: PitterStore
  tab: TerminalTab | FilesTab
  children: ReactNode
  renderFiles?: (tab: FilesTab) => ReactNode
}) {
  const [fileView, setFileView] = useState<string>()
  const { t } = useI18n()
  const host = tab.kind === 'terminal' ? shownPane(tab)?.hostId : undefined
  const id = tab.kind === 'files' ? tab.connectionId : host && isSshHost(host) ? connectionIdOf(host) : undefined
  if (!id) return children
  const terminal = async () => {
    const { ssh } = store.get()
    const last = ssh.terminals.findLast((x) => x.connectionId === id)
    if (last) store.attachTerminal(last.hostId, last.terminalId, ssh.connections.find((c) => c.id === id)?.name ?? '')
    else await store.openConnection(id)
  }
  const split = async () => {
    if (tab.kind === 'files') await terminal()
    else store.openFilesTab(id)
    const { activeTabId, tabs, groups } = store.get()
    const other = tabs.find((x) => x.id === activeTabId)
    if (!other || other.id === tab.id || groups.of[other.id] !== groups.of[tab.id]) return
    if (tab.kind === 'files' && other.kind === 'terminal' && shownPane(other)?.hostId === sshHostOf(id))
      store.splitTab(other.id, 'left', groups.of[tab.id])
    if (tab.kind === 'terminal' && other.kind === 'files' && other.connectionId === id)
      store.splitTab(other.id, 'right', groups.of[tab.id])
  }
  const inline = renderFiles && tab.kind === 'terminal' && fileView === id
  return (
    <div className="cn-work">
      <PanelTabs<'terminal' | 'files'>
        tabs={[
          { id: 'terminal', label: t('db.terminal') },
          { id: 'files', label: t('db.files') },
        ]}
        active={inline ? 'files' : tab.kind}
        onPick={(kind) => {
          if (renderFiles && tab.kind === 'terminal') {
            setFileView(kind === 'files' ? id : undefined)
            return
          }
          if (kind !== tab.kind) {
            if (kind === 'files') store.openFilesTab(id)
            else void terminal()
          }
        }}
        right={
          <button className="cn-split" onClick={() => void split()}>
            {t('db.split')}
          </button>
        }
      />
      {inline ? renderFiles({ id: tab.id, kind: 'files', connectionId: id, title: '' }) : children}
    </div>
  )
}
