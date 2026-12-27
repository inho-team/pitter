import { nodeGroup, outcomes } from '@pitter/protocol'
import { NodeFields, Field, label, box, type Props } from './NodeFields.js'
import type { MessageKey } from '../i18n/en.js'
import { branchLabel } from './labels.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'

/** 고른 노드의 속성(시안 4.11절 오른쪽 패널). 종류마다 필드가 다르다. */
export function Properties(p: Props) {
  const { t } = useI18n()
  const n = p.node

  const outs = p.edges.filter((e) => e.from === n.id)
  const targets = p.nodes.filter((x) => x.id !== n.id && !outs.some((e) => e.to === x.id))
  const branches = outcomes(n)
  const title = (id: string) => p.nodes.find((x) => x.id === id)?.title ?? id

  return (
    <aside
      aria-label={t('wf.properties')}
      style={{
        flex: '0 0 300px',
        boxSizing: 'border-box',
        borderLeft: '1px solid var(--line)',
        background: 'var(--panel)',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        overflowY: 'auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {n.title}
        </span>
        <span
          style={{
            fontSize: 11,
            padding: '1px 8px',
            borderRadius: 999,
            background: 'var(--taggray)',
            color: 'var(--text4)',
            whiteSpace: 'nowrap',
          }}
        >
          {t(`wf.group.${nodeGroup(n.kind)}` as MessageKey)}
        </span>
      </div>
      <Field name={t('wf.title')}>
        <input
          aria-label={t('wf.title')}
          value={n.title}
          maxLength={80}
          onChange={(e) => p.onPatch({ title: e.target.value })}
          style={box}
        />
      </Field>
      <Field name={t('wf.description')}>
        <input
          aria-label={t('wf.description')}
          value={n.sub}
          maxLength={160}
          onChange={(e) => p.onPatch({ sub: e.target.value })}
          style={box}
        />
      </Field>
      <NodeFields {...p} />
      {branches.length > 0 && (
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          {t('wf.branchesHint', { names: branches.map((b) => branchLabel(t, n, b)).join(' · ') })}
        </span>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={label}>{t('wf.next')}</span>
        {outs.map((e) => (
          <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              → {title(e.to)}
            </span>
            {branches.length > 0 && (
              <select
                aria-label={t('wf.branchLabel')}
                value={e.label ?? ''}
                onChange={(ev) => p.onEdgeLabel(e.id, ev.target.value)}
                style={{ ...box, width: 96 }}
              >
                <option value="" />
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {branchLabel(t, n, b)}
                  </option>
                ))}
              </select>
            )}
            <button
              aria-label={t('wf.removeEdge')}
              title={t('wf.removeEdge')}
              onClick={() => p.onRemoveEdge(e.id)}
              style={{ width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <CloseIcon size={12} />
            </button>
          </div>
        ))}
        <select
          aria-label={t('wf.connectTo')}
          value=""
          onChange={(e) => e.target.value && p.onConnect(e.target.value)}
          style={box}
        >
          <option value="">{t('wf.pick')}</option>
          {targets.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </div>
      <button
        onClick={p.onDelete}
        style={{
          height: 32,
          borderRadius: 8,
          border: '1px solid var(--line2)',
          color: 'var(--redtext)',
          fontSize: 12.5,
          marginTop: 'auto',
        }}
      >
        {t('wf.deleteStep')}
      </button>
    </aside>
  )
}
