import { memberOf, ticketKey } from '@pitter/protocol'
import { tabTarget } from '../panel-routing.js'
import { VIEW_NAMES, VIEWS } from '../../views/view-look.js'
import { tabTitle } from '../TabRow.js'
import { QuickMove, type MoveItem } from '../QuickMove.js'
import { botMoves } from '../quick-move.js'
import { keyHint } from './shared.js'
import { type AppModel } from './model.js'

export function MoveDialog({ model }: { model: AppModel }) {
  const {
    store,
    who,
    t,
    hosts,
    tabs,
    selected,
    servers,
    setOverview,
    offline,
    setFinding,
    setRemoteOpen,
    openSettings,
    moving,
    closeMove,
    selectTarget,
    opening,
    chooseChannel,
    newTerminal,
    newBrowser,
    spaces,
    openView,
    members,
    openMember,
    tickets,
    setTicketAt,
    scenesReady,
    spaceLabel,
    chats,
  } = model
  return (
    <>
      {moving && (
        <QuickMove
          onClose={closeMove}
          items={[
            ...chats.map((s): MoveItem => ({
              id: `chat:${s.hostId}/${s.sessionId}`,
              group: 'chats',
              title: s.title,
              detail: [t(`agent.status.${s.status}`), model.advanced && spaceLabel(s)].filter(Boolean).join(' · '),
              // Bot의 채팅은 탭 이름이 Bot 이름이다.
              keywords: `${s.agent} ${memberOf(members, s)?.name ?? ''}`,
              run: opening(() => {
                setOverview(false)
                selectTarget(s)
                store.attachAgent(s.hostId, s.sessionId)
              }),
            })),
            ...botMoves(members, chats, (id) =>
              opening(() => {
                setOverview(false)
                openMember(id)
              })(),
            ),
            ...tabs
              // 에이전트 탭은 위의 채팅과 같은 곳이다.
              .filter((x) => x.kind !== 'agent' || !chats.some((s) => s.sessionId === x.sessionId))
              .map((x): MoveItem => ({
                id: `tab:${x.id}`,
                group: 'tabs',
                title: tabTitle(x),
                detail: '',
                run: opening(() => {
                  setOverview(false)
                  selectTarget(tabTarget(store.get(), x.id))
                  store.activate(x.id)
                }),
              })),
            ...(model.advanced ? spaces : [])
              .filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected'))
              .map((s): MoveItem => ({
                id: `space:${s.hostId}/${s.worktreeId}`,
                group: 'spaces',
                title: s.label.split(' · ').slice(2).join(' · '),
                detail: s.label.split(' · ').slice(0, 2).join(' · '),
                run: () => chooseChannel(s),
              })),
            ...tickets.map((k): MoveItem => ({
              id: `ticket:${k.id}`,
              group: 'tickets',
              title: k.title,
              detail: `${ticketKey(k)} · ${t(`ticket.status.${k.status}`)}`,
              run: () => setTicketAt({ id: k.id }),
            })),
            ...servers.map((c): MoveItem => ({
              id: `server:${c.id}`,
              group: 'servers',
              title: c.name,
              detail: `${c.user}@${c.host}`,
              run: opening(() => {
                setOverview(false)
                void store.openConnection(c.id)
              }),
            })),
            ...(
              [
                ['menu.terminal', '⌃`', newTerminal],
                ...(window.pitter?.browser ? ([['menu.browser', '⌘⇧B', newBrowser]] as const) : []),
                ['find.name', '⌘P', () => setFinding('name')],
                ['find.text', '⌘⇧F', () => setFinding('text')],
                ['right.tickets', '', () => model.openLeft('tickets')],
                ['ticket.new', '', () => setTicketAt({})],
                ...VIEW_NAMES.map((view) => [VIEWS[view].title, '', () => openView(view)] as const),
                ['remote.title', '', () => setRemoteOpen(true)],
                ...(who?.kind !== 'device'
                  ? ([
                      ['menu.logs', '', () => store.openLog({ kind: 'app' }, t('logs.appTab'))],
                      ['settings.openAutomations', '', () => openSettings('automations')],
                      ['settings.openPlugins', '', () => openSettings('plugins')],
                    ] as const)
                  : []),
                ...(scenesReady
                  ? ([['menu.scenes', '', () => store.openScene(undefined, t('scene.list'))]] as const)
                  : []),
                ['header.settings', '⌘,', () => openSettings()],
              ] as const
            )
              // 파일 찾기는 연결된 워크트리가 있어야 한다.
              .filter(
                ([key]) =>
                  model.advanced || !(key.startsWith('find.') || key === 'menu.terminal' || key === 'panel.workBoard'),
              )
              .filter(([key]) => !key.startsWith('find.') || (selected && !offline))
              .map(([key, keys, run]): MoveItem => ({
                id: key,
                group: 'actions',
                title: t(key),
                detail: keyHint(keys),
                run,
              })),
          ]}
        />
      )}
    </>
  )
}
