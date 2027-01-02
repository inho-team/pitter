import type { Translate } from '../i18n/index.js'

/** Duty text per role. */
const DUTIES = {
  'Release manager': 'member.write.release',
  'Build engineer': 'member.write.build',
  QA: 'member.write.qa',
  'Backend developer': 'member.write.backend',
  'Windows engineer': 'member.write.windows',
  'Docs reviewer': 'member.write.docs',
} as const

/** Drafts instructions from the name, role and team, in the language of the screen. The server adds the personality separately to the first message. Does not call an LLM. */
export function autoWrite(t: Translate, { name, role, team }: { name: string; role: string; team: string }): string {
  const kind = role ? (team ? 'both' : 'role') : team ? 'team' : 'name'
  const duty = Object.hasOwn(DUTIES, role) ? DUTIES[role as keyof typeof DUTIES] : 'member.write.other'
  return [t(`member.write.${kind}`, { name, role, team }), `- ${t(duty)}`, `- ${t('member.write.done')}`].join('\n')
}
