import { translator } from '../i18n/tables.js'
import type { StudioProject } from '@pitter/protocol'
import type { PitterClient } from './client.js'

function preview(project: StudioProject, at: number) {
  const i = project.scenes.findIndex((s) => at < s.end)
  const index = i < 0 ? project.scenes.length - 1 : i
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createLinearGradient(0, 0, 960, 540)
  gradient.addColorStop(0, '#122543')
  gradient.addColorStop(1, index ? '#266362' : '#674195')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 960, 540)
  ctx.fillStyle = '#9cf4dd'
  ctx.fillRect(75, 178, 72, 8)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 58px sans-serif'
  ctx.fillText(project.scenes[index]!.heading ?? '', 75, 272, 810)
  ctx.font = '30px sans-serif'
  ctx.fillText(project.lines[index]!.narration, 75, 348, 810)
  return canvas.toDataURL()
}

function move<T extends { start: number; end: number }>(rows: T[], from: number, to: number) {
  const slots = rows.map(({ start, end }) => ({ start, end }))
  rows.splice(to, 0, rows.splice(from, 1)[0]!)
  rows.forEach((row, i) => Object.assign(row, slots[i]))
}

export function demoStudio(lang: 'ko' | 'en'): PitterClient['video']['studio'] {
  const projects = new Map<string, StudioProject>()
  const undo = new Map<string, StudioProject>()
  const t = translator(lang)
  for (const name of ['hello', 'prices']) {
    const episode = '/projects/videos/' + name + '/episode.json'
    const headings =
      name === 'hello'
        ? [t('studio.sample.hello'), t('studio.sample.goodbye')]
        : [t('studio.sample.thisMonth'), t('studio.sample.lastMonth')]
    const captions = name === 'hello' ? [t('studio.sample.welcome'), t('studio.sample.thanks')] : ['$24', '$28']
    const spans = [
      { start: 0, end: 4 },
      { start: 4, end: 8 },
    ]
    projects.set(episode, {
      episode,
      seq: 1,
      revision: '1',
      fps: 30,
      totalSecs: 8,
      draft: true,
      canUndo: false,
      pending: [],
      history: [],
      scenes: spans.map((span, i) => ({ ...span, kind: 'title', heading: headings[i]! })),
      lines: spans.map((span, i) => ({ ...span, id: 'n' + i, narration: captions[i]! })),
    })
  }
  return async (q) => {
    if (q.action === 'recent') return { recent: [...projects.keys()] }
    const p = projects.get(q.episode)
    if (!p) throw new Error('Unknown sample')
    if (q.action === 'open') return { project: p }
    if (q.action === 'poll') return q.since === p.seq ? {} : { project: p }
    if (q.revision !== p.revision) throw new Error('Stale revision')
    if (q.action === 'preview') return { image: preview(p, q.at) }
    const next = structuredClone(p)
    if (q.action === 'undo') {
      const previous = undo.get(q.episode)
      if (!previous) throw new Error('No previous version')
      Object.assign(next, previous, { canUndo: false })
      undo.delete(q.episode)
    } else {
      if (q.action === 'edit') {
        const e = q.edit
        if (e.target === 'scene' && e.field === 'heading') next.scenes[e.index]!.heading = e.value
        else if (e.field === 'narration') next.lines[e.index]!.narration = e.value
        else throw new Error('Unsupported sample field')
      } else if (q.action === 'move') {
        move(next.scenes, q.from, q.to)
        move(next.lines, q.from, q.to)
      } else throw new Error('Unsupported sample action')
      undo.set(q.episode, p)
      next.canUndo = true
    }
    next.seq = p.seq + 1
    next.revision = String(next.seq)
    projects.set(q.episode, next)
    return { project: next }
  }
}
