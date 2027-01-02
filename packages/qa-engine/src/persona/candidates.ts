import { fingerprint, type QaFinding } from '../contract.js'
import { plain } from './report.js'

export type PersonaFindings = {
  persona: string
  /** Path from the candidate file to the bundle. */
  folder: string
  findings: readonly QaFinding[]
}
type Report = { persona: string; folder: string; finding: QaFinding }

/** Personas differ in window, theme and goal, so the view is left out when their findings are matched. */
const problemKey = (finding: QaFinding) => fingerprint({ ...finding, view: '*' })

function section(key: string, reports: readonly Report[]): string {
  const { finding } = reports[0]!
  const personas = [...new Set(reports.map(({ persona }) => persona))]
  const words = reports.map(
    ({ persona, finding: { view, expected, actual } }) =>
      `- ${persona}, ${view}\n  - Expected: ${plain(expected)}\n  - Reported: ${plain(actual)}`,
  )
  const evidence = reports.flatMap(({ folder, finding: { shots } }) => shots.map((shot) => `- ${folder}/${shot}`))
  return [
    `## ${finding.severity} ${finding.category}: ${plain(finding.rule)} at ${plain(finding.where)}`,
    `- [ ] Needs human confirmation. Look at the pictures before opening an issue.`,
    `Reported by ${plain(personas.join(', '))}. Matched as \`${key.slice(0, 12)}\`.`,
    `### What was reported\n\n${words.join('\n')}`,
    `### Steps of the first report\n\n${finding.steps.map((step, i) => `${i + 1}. ${plain(step)}`).join('\n') || 'None.'}`,
    `### Evidence\n\n${[...new Set(evidence)].join('\n')}`,
  ].join('\n\n')
}

/** Drafts for a person to read. Nothing here opens an issue. */
export function issueCandidates(bundles: readonly PersonaFindings[]): string {
  const groups = new Map<string, Report[]>()
  const reports = bundles.flatMap(({ findings, ...from }) => findings.map((finding) => ({ ...from, finding })))
  // The most severe report comes first and leads its group.
  for (const report of reports.toSorted((a, b) => a.finding.severity.localeCompare(b.finding.severity))) {
    const key = problemKey(report.finding)
    groups.set(key, [...(groups.get(key) ?? []), report])
  }
  const intro = `# Issue candidates\n\n${groups.size} candidates from ${reports.length} reports by ${bundles.length} personas. AI personas make mistakes: a candidate is a lead, not a confirmed problem. No issue was created.`
  return `${[intro, ...[...groups].map(([key, group]) => section(key, group))].join('\n\n')}\n`
}
