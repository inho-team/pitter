import { hostRows } from './HostRows.js'
import { type Props, useSpacesTree, type SpacesTreeModel } from './use-spaces-tree.js'
import { SpaceList } from '../browser/SpaceList.js'
import { treeKeyDown } from './tree-parts.js'
import { SearchIcon, PickIcon } from '../theme/icons.js'

/** 왼쪽 Spaces 본문(4.0.3절): 기기 → 그룹 → 저장소 → 워크트리 → 그 워크트리의 세션·터미널과 자식 워크트리. */
export function SpacesTree(props: Props) {
  const model = useSpacesTree(props)
  const { memory, hosts, empty, spaces, onSpace, t, section, searching, toggle, rows } = model
  return (
    <>
      {treeTools(model)}
      <section
        ref={section}
        onScroll={(e) => {
          if (!searching) memory?.saveScroll(e.currentTarget.scrollTop)
        }}
        className="workspace-tree"
        onKeyDown={(e) => treeKeyDown(e, toggle)}
        style={{
          flex: '1 1 0',
          minHeight: 0,
          overflowY: 'auto',
          padding: '6px 7px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {!searching && spaces.length > 0 && (
          <div role="group" aria-label={t('space.group')}>
            <div className="lbl" style={{ padding: 8 }}>
              {t('space.group')} {spaces.length}
            </div>
            <SpaceList spaces={spaces} onOpen={(id) => onSpace?.(id)} />
          </div>
        )}
        {hosts.length === 0 && empty}
        {searching && !rows.some((r) => r.list.length || r.pinned.length) && (
          <div role="status" className="lbl" style={{ padding: 10 }}>
            {t('panel.empty')}
          </div>
        )}
        {rows.map((row) => hostRows(model, row))}
      </section>
    </>
  )
}

function treeTools(model: SpacesTreeModel) {
  const {
    hosts,
    selected,
    t,
    change,
    query,
    setQuery,
    sort,
    setSort,
    sorting,
    setSorting,
    setTemporary,
    section,
    previous,
    searching,
    locate,
    repoKeys,
    allClosed,
    foldLabel,
    hasRecent,
  } = model
  return (
    <>
      {hosts.length > 0 && (
        <div className="space-tools">
          <label className="field-box" data-fill="">
            <SearchIcon size={14} />
            <input
              type="search"
              aria-label={t('panel.find')}
              placeholder={t('panel.find')}
              value={query}
              onChange={(e) => {
                if (!searching) previous.current = section.current?.scrollTop ?? 0
                setQuery(e.target.value)
                setTemporary(new Set())
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation()
                  setQuery('')
                }
                if (e.key === 'Enter')
                  section.current?.querySelector<HTMLElement>('[data-kind=worktree] [data-nav]')?.focus()
              }}
            />
          </label>
          <div
            className="sort-workspaces"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setSorting(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && sorting) {
                e.stopPropagation()
                setSorting(false)
                e.currentTarget.querySelector('button')?.focus()
              }
            }}
          >
            <button
              aria-haspopup="menu"
              aria-expanded={sorting}
              aria-label={t('panel.sort')}
              title={t('panel.sort') + ' · ' + t(`panel.${sort}`)}
              onClick={() => setSorting(!sorting)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                aria-hidden
              >
                <path d="M1 4h9M1 8h6M1 12h4M12 3v10m-3-3 3 3 3-3" />
              </svg>
            </button>
            {sorting && (
              <div role="menu" aria-label={t('panel.sort')}>
                {(['original', 'name', 'recent', 'status'] as const).map((order) => (
                  <button
                    role="menuitemradio"
                    key={order}
                    aria-checked={order === sort}
                    disabled={order === 'recent' && !hasRecent}
                    onClick={(e) => {
                      setSort(order)
                      setSorting(false)
                      e.currentTarget.closest('.sort-workspaces')?.querySelector('button')?.focus()
                    }}
                  >
                    {t(`panel.${order}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            title={foldLabel}
            aria-label={foldLabel}
            disabled={!repoKeys.length || sort === 'status'}
            onClick={() =>
              searching ? setTemporary(new Set(allClosed ? [] : repoKeys)) : change(repoKeys, !allClosed)
            }
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden
            >
              <path d={allClosed ? 'M4 6l4-4 4 4M4 10l4 4 4-4' : 'M4 2l4 4 4-4M4 14l4-4 4 4'} />
            </svg>
          </button>
          <button title={t('panel.reveal')} aria-label={t('panel.reveal')} disabled={!selected} onClick={locate}>
            <PickIcon size={15} />
          </button>
        </div>
      )}
    </>
  )
}

export { TreeMemory } from './use-spaces-tree.js'
