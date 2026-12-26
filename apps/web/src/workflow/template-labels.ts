import { workflowTemplate, type Member, type Workflow, type WorkflowNode } from '@pitter/protocol'
import { translator, type Lang } from '../i18n/index.js'

type Kind = 'review' | 'release' | 'blank' | 'routine'

export function displayWorkflow(lang: Lang, wf: Workflow, members: Member[]): Workflow {
  if (lang !== 'ko' || wf.process) return wf
  const byId = (id: string) => wf.nodes.find((n) => n.id === id)
  const kind: Kind =
    wf.scope === 'member'
      ? 'routine'
      : byId('n1')?.kind === 'trigger.manual'
        ? 'blank'
        : byId('n3')?.kind === 'flow.parallel'
          ? 'release'
          : 'review'
  const ids = kind === 'routine' ? ['a2', 'a7'] : kind === 'release' ? ['n2', 'n4', 'n5'] : ['n3']
  const people = ids.flatMap((id) => members.filter((m) => m.id === byId(id)?.config.who))
  const original = workflowTemplate(wf.scope, kind, people)
  if (!original.nodes.every((n) => byId(n.id)?.kind === n.kind)) return wf
  const t = translator(lang)
  const values = {
    person0: people[0]?.name ?? t('template.assignee'),
    person1: people[1]?.name ?? t(kind === 'routine' ? 'template.lead' : 'template.assignee'),
    person2: people[2]?.name ?? t('template.assignee'),
  }
  function label(id: string, field: 'title' | 'sub', fallback: string) {
    const key = `template.${kind}.${id}.${field}`
    return t.hasKey(key) ? t(key, values) : fallback
  }
  return {
    ...wf,
    name: wf.name === original.name ? t(`template.${kind}.name`) : wf.name,
    nodes: wf.nodes.map((n) => {
      const base = original.nodes.find((x) => x.id === n.id)
      if (!base) return n
      return {
        ...n,
        title: n.title === base.title ? label(n.id, 'title', n.title) : n.title,
        sub: n.sub === base.sub ? label(n.id, 'sub', n.sub) : n.sub,
      }
    }),
  }
}

// Preserve the original language of untouched fields.
export function originalLabels(raw: Workflow, shown: Workflow, draft: { name: string; nodes: WorkflowNode[] }) {
  return {
    name: draft.name === shown.name ? raw.name : draft.name,
    nodes: draft.nodes.map((n) => {
      const before = shown.nodes.find((x) => x.id === n.id)
      const source = raw.nodes.find((x) => x.id === n.id)
      if (!before || !source) return n
      return {
        ...n,
        title: n.title === before.title ? source.title : n.title,
        sub: n.sub === before.sub ? source.sub : n.sub,
      }
    }),
  }
}
