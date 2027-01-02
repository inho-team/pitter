import type { ProjectPreferences } from '@pitter/protocol'
import { ProjectMark } from '../chrome/ProjectMark.js'
import { useI18n } from '../i18n/index.js'

export function groupProjects(rows: ProjectPreferences[]) {
  const groups = new Map<string, ProjectPreferences[]>()
  for (const row of rows) {
    const key = row.groupName ? (row.groupId ?? '') : ''
    const bucket = groups.get(key) ?? []
    bucket.push(row)
    groups.set(key, bucket)
  }
  for (const members of groups.values()) members.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
  return groups
}

export function ProjectList({
  groups,
  selected,
  select,
  busy,
}: {
  groups: ReturnType<typeof groupProjects>
  selected: string
  select: (id: string) => void
  busy: boolean
}) {
  const { t } = useI18n()
  return (
    <section aria-label={t('settings.projects')} className="project-hub">
      {Array.from(groups, ([id, members]) => {
        const counts = new Map<string, number>()
        for (const { values } of members) counts.set(values.displayName, (counts.get(values.displayName) ?? 0) + 1)
        return (
          <div key={id}>
            {id && <h3>{members[0]?.groupName}</h3>}
            <div className="project-cards">
              {members.map(({ id, values }, index) => (
                <button
                  type="button"
                  key={id}
                  disabled={busy}
                  aria-pressed={selected === id}
                  onClick={() => select(id)}
                >
                  <ProjectMark name={values.displayName} color={values.badgeColor} icon={values.repoIcon} size={28} />
                  <span>
                    {values.displayName}
                    {counts.get(values.displayName)! > 1 && ' · ' + (index + 1)}
                    {values.worktreeBaseRef && <small>{values.worktreeBaseRef}</small>}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </section>
  )
}
