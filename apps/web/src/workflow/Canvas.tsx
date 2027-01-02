import type { Member, RunStep, WorkflowEdge, WorkflowNode } from '@pitter/protocol'
import { Maximize, Minus, Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react'
import type { MessageKey } from '../i18n/en.js'
import { branchLabel } from './labels.js'
import { useI18n } from '../i18n/index.js'
import { BadgePill, NodeIcon, runBadge, isBackLabel } from './kinds.js'
import './canvas.css'

export const NODE_W = 200
export const NODE_H = 64
const line = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
const STAGE_W = 830
const STAGE_H = 600

export type Selection = { node: string } | { edge: string } | null

type Props = {
  warnings: ReadonlyMap<string, unknown>
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  members: Member[]
  /** The step a live run is at. Empty while nothing runs, because this screen edits the definition. */
  steps: Record<string, RunStep>
  queued?: boolean
  selection: Selection
  onSelect(s: Selection): void
  onMove(id: string, x: number, y: number): void
  onConnect(from: string, to: string): void
  /** 팔레트에서 끌어 놓은 종류. */
  onDropKind(kind: string, x: number, y: number): void
}

type Drag = { id: string; dx: number; dy: number } | null
type Link = { from: string; x: number; y: number } | null

/**
 * 선 경로. 오른쪽에 있으면 오른쪽 출력 → 왼쪽 입력, 아래에 있으면 아래 → 위,
 * 위로 되돌아가면(시안 n6→n2) 두 노드의 왼쪽 바깥으로 돌아간다.
 */
export function path(a: WorkflowNode, b: WorkflowNode): { d: string; mx: number; my: number } {
  if (b.x >= a.x + NODE_W - 10 || Math.abs(b.y - a.y) < NODE_H) {
    const x1 = a.x + NODE_W
    const y1 = a.y + NODE_H / 2
    const x2 = b.x
    const y2 = b.y + NODE_H / 2
    const bend = Math.max(40, Math.abs(x2 - x1) / 2)
    return {
      d: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
    }
  }
  if (b.y > a.y) {
    const x1 = a.x + NODE_W / 2
    const y1 = a.y + NODE_H
    const x2 = b.x + NODE_W / 2
    const y2 = b.y
    const bend = Math.max(30, (y2 - y1) / 2)
    return {
      d: `M${x1} ${y1} C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
    }
  }
  const x1 = a.x
  const y1 = a.y + NODE_H / 2
  const x2 = b.x
  const y2 = b.y + NODE_H / 2
  const out = Math.min(x1, x2) - 50
  return { d: `M${x1} ${y1} C${out} ${y1} ${out} ${y2} ${x2} ${y2}`, mx: out + 12, my: (y1 + y2) / 2 }
}

/** 노드 캔버스(시안 4.11절). 노드는 끌어 옮기고, 오른쪽 포트에서 다른 노드로 끌어 잇는다. */
export function Canvas(p: Props) {
  const { t } = useI18n()
  const { view, zoom, fitted, setZoom } = useZoom(p.nodes)
  const { stage, setDrag, link, setLink, byId, w, h, local, onPointerMove, onPointerUp, onDrop } = useCanvasDrag(
    p,
    zoom,
  )
  const linkFrom = link ? byId.get(link.from) : undefined

  return (
    <div className="wf-stage">
      <div
        ref={view}
        className="wf-scroll"
        data-linking={!!link || undefined}
        onDragOver={(e) => e.dataTransfer.types.includes('application/x-pitter-node') && e.preventDefault()}
        onDrop={onDrop}
      >
        <div style={{ width: w * zoom, height: h * zoom, minWidth: '100%', minHeight: '100%', overflow: 'hidden' }}>
          <div
            ref={stage}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerDown={(e) => e.target === e.currentTarget && p.onSelect(null)}
            style={{
              position: 'relative',
              width: w,
              height: h,
              transform: zoom === 1 ? undefined : `scale(${zoom})`,
              transformOrigin: '0 0',
              backgroundImage: 'radial-gradient(var(--line2) 1px, transparent 1px)',
              backgroundSize: '18px 18px',
            }}
          >
            <svg width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
              {p.edges.map((e) => {
                const a = byId.get(e.from)
                const b = byId.get(e.to)
                if (!a || !b) return null
                const { d } = path(a, b)
                const back = isBackLabel(e.label)
                const sel = p.selection && 'edge' in p.selection && p.selection.edge === e.id
                return (
                  <g key={e.id}>
                    <path
                      d={d}
                      fill="none"
                      stroke={back ? 'var(--redtext)' : sel ? 'var(--accent)' : 'var(--line4)'}
                      strokeWidth={sel ? 2.4 : 1.6}
                      strokeDasharray={back ? '5 4' : undefined}
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={12}
                      style={{ cursor: 'pointer' }}
                      onPointerDown={(ev) => {
                        ev.stopPropagation()
                        p.onSelect({ edge: e.id })
                      }}
                    />
                  </g>
                )
              })}
              {linkFrom && link && (
                <path
                  d={`M${linkFrom.x + NODE_W} ${linkFrom.y + NODE_H / 2} L${link.x} ${link.y}`}
                  stroke="var(--accent)"
                  strokeWidth={1.6}
                  strokeDasharray="4 3"
                />
              )}
            </svg>
            {p.edges.map((e) => {
              const a = byId.get(e.from)
              const b = byId.get(e.to)
              if (!a || !b || !e.label) return null
              const { mx, my } = path(a, b)
              const back = isBackLabel(e.label)
              return (
                <span
                  key={`l-${e.id}`}
                  style={{
                    position: 'absolute',
                    left: mx,
                    top: my,
                    transform: 'translate(-50%, -50%)',
                    padding: '1px 6px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    background: 'var(--bg)',
                    border: `1px solid ${back ? 'var(--redtext)' : 'var(--line2)'}`,
                    color: back ? 'var(--redtext)' : 'var(--green)',
                    pointerEvents: 'none',
                  }}
                >
                  {branchLabel(t, a, e.label)}
                </span>
              )
            })}
            {p.nodes.map((n) => {
              const sel = p.selection && 'node' in p.selection && p.selection.node === n.id
              const step = p.steps[n.id]
              return (
                <div
                  key={n.id}
                  data-node={n.id}
                  data-selected={sel || undefined}
                  style={{
                    position: 'absolute',
                    left: n.x,
                    top: n.y,
                    width: NODE_W,
                    height: NODE_H,
                    boxSizing: 'border-box',
                    borderRadius: 12,
                    background: 'var(--panel)',
                    border: `1.5px solid ${sel ? 'var(--accent)' : 'var(--line2)'}`,
                    boxShadow: sel ? '0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent)' : 'none',
                    touchAction: 'none',
                  }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).dataset.port) return
                    const at = local(e)
                    setDrag({ id: n.id, dx: at.x - n.x, dy: at.y - n.y })
                    p.onSelect({ node: n.id })
                  }}
                >
                  <button
                    aria-label={n.title}
                    aria-pressed={!!sel}
                    onClick={() => p.onSelect({ node: n.id })}
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '0 12px',
                      textAlign: 'left',
                      cursor: 'grab',
                    }}
                  >
                    <NodeIcon node={n} members={p.members} />
                    <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ ...line, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{n.title}</span>
                      <span style={{ ...line, fontSize: 12, color: 'var(--muted)' }}>{n.sub}</span>
                    </span>
                  </button>
                  {p.warnings.has(n.id) && (
                    <span style={{ position: 'absolute', top: '100%', left: 4, fontSize: 12, color: 'var(--redtext)' }}>
                      {t('wf.sameFamily')}
                    </span>
                  )}
                  {step && (
                    <span style={{ position: 'absolute', top: -11, right: 10 }}>
                      <BadgePill
                        badge={runBadge(step, p.queued)}
                        label={t(runBadge(step, p.queued).key as MessageKey)}
                      />
                    </span>
                  )}
                  <span
                    data-port="in"
                    data-linked={p.edges.some((e) => e.to === n.id) || undefined}
                    style={port('left')}
                  />
                  <span
                    data-port="out"
                    data-linked={p.edges.some((e) => e.from === n.id) || undefined}
                    style={{ ...port('right'), cursor: 'crosshair' }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      const at = local(e)
                      setLink({ from: n.id, x: at.x, y: at.y })
                    }}
                  />
                </div>
              )
            })}
            {p.nodes.length === 0 && (
              <p style={{ position: 'absolute', left: 24, top: 24, margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                {t('wf.empty')}
              </p>
            )}
          </div>
        </div>
      </div>
      <ZoomBar zoom={zoom} fitted={fitted} setZoom={setZoom} />
    </div>
  )
}

/** Zoom out, the current size, zoom in, and back to fitting the window. */
function ZoomBar({ zoom, fitted, setZoom }: { zoom: number; fitted: boolean; setZoom(value?: number): void }) {
  const { t } = useI18n()
  return (
    <div className="wf-zoom" role="group" aria-label={t('wf.zoom')}>
      <button
        type="button"
        aria-label={t('wf.zoomOut')}
        title={t('wf.zoomOut')}
        disabled={zoom <= MIN_ZOOM}
        onClick={() => setZoom(zoom - 0.1)}
      >
        <Minus size={14} />
      </button>
      <span>{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        aria-label={t('wf.zoomIn')}
        title={t('wf.zoomIn')}
        disabled={zoom >= 1}
        onClick={() => setZoom(zoom + 0.1)}
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        aria-label={t('wf.zoomFit')}
        title={t('wf.zoomFit')}
        aria-pressed={fitted}
        onClick={() => setZoom()}
      >
        <Maximize size={14} />
      </button>
    </div>
  )
}

function port(side: 'left' | 'right') {
  return {
    position: 'absolute',
    top: NODE_H / 2 - 6,
    [side]: -7,
    width: 12,
    height: 12,
    borderRadius: '50%',
    background: 'var(--bg)',
    border: '2px solid var(--line4)',
    boxSizing: 'border-box',
  } as const
}

export const MIN_ZOOM = 0.5

/** Shrinks the graph until its last column fits, so a narrow screen never cuts a node in half. */
function useZoom(nodes: WorkflowNode[]) {
  const view = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const [picked, pick] = useState<number>()
  useLayoutEffect(() => {
    const el = view.current
    if (!el) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const right = Math.max(0, ...nodes.map((n) => n.x + NODE_W + 16))
  const clamp = (value: number) => Math.min(1, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
  const fit = room && right > room ? clamp(Math.floor((room / right) * 100) / 100) : 1
  const setZoom = (value?: number) => pick(value === undefined ? undefined : clamp(value))
  return { view, zoom: picked ?? fit, fitted: picked === undefined, setZoom }
}

function useCanvasDrag(p: Props, zoom: number) {
  const stage = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag>(null)
  const [link, setLink] = useState<Link>(null)
  const byId = new Map(p.nodes.map((n) => [n.id, n]))
  const w = Math.max(STAGE_W, ...p.nodes.map((n) => n.x + NODE_W + 60))
  const h = Math.max(STAGE_H, ...p.nodes.map((n) => n.y + NODE_H + 80))

  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current?.getBoundingClientRect()
    return { x: (e.clientX - (r?.left ?? 0)) / zoom, y: (e.clientY - (r?.top ?? 0)) / zoom }
  }
  const onPointerMove = (e: PointerEvent) => {
    const at = local(e)
    if (drag) p.onMove(drag.id, Math.max(0, Math.round(at.x - drag.dx)), Math.max(0, Math.round(at.y - drag.dy)))
    else if (link) setLink({ ...link, x: at.x, y: at.y })
  }
  const onPointerUp = (e: PointerEvent) => {
    if (link) {
      const el = document.elementFromPoint?.(e.clientX, e.clientY)
      const to = el?.closest<HTMLElement>('[data-node]')?.dataset.node
      if (to && to !== link.from) p.onConnect(link.from, to)
    }
    setDrag(null)
    setLink(null)
  }
  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData('application/x-pitter-node')
    if (!kind) return
    e.preventDefault()
    const at = local(e)
    p.onDropKind(kind, Math.max(0, Math.round(at.x - NODE_W / 2)), Math.max(0, Math.round(at.y - NODE_H / 2)))
  }
  return { stage, setDrag, link, setLink, byId, w, h, local, onPointerMove, onPointerUp, onDrop }
}
