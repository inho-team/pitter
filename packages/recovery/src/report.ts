import { redact, type Counts, type Category } from './redact.js'

export const titleLimit = 120
export const descriptionLimit = 12000
export const markdownLimit = 16000
export const reportRepository = 'inho-team/pitter-releases'
const base = `https://github.com/${reportRepository}/issues/new?template=bug_report.yml&title=`

export function reportPreview(title: string, markdown: string) {
  const counts: Counts = {}
  const safeTitle = redact(title.replace(/[\ud800-\udfff]/gu, '�'), counts)
    .value.replace(/[\r\n]+/g, ' ')
    .trim()
  const body = redact(markdown.replace(/[\ud800-\udfff]/gu, '�'), counts).value
  const url = base + encodeURIComponent(safeTitle)
  const full = url + '&body=' + encodeURIComponent(body)
  const long = full.length > 2000
  return { title: safeTitle, body, counts, long, url: long ? url : full }
}

export function summary(counts: Counts, t: (key: `report.${Category}`) => string) {
  return (Object.keys(counts) as Category[]).map((k) => t(`report.${k}`) + ' × ' + counts[k]).join(', ')
}

export type Preview = ReturnType<typeof reportPreview>
type Form = {
  title: string
  text: string
  editing: boolean
  preview?: Preview
  consent: boolean
  copied?: Preview
  failed?: boolean
}
export const emptyForm: Form = { title: '', text: '', editing: false, consent: false }
type Action =
  | { title: string }
  | { text: string }
  | { preview: Preview }
  | { copied: Preview }
  | 'edit'
  | 'consent'
  | 'failed'
  | 'reset'
export function reportForm(state: Form, action: Action): Form {
  switch (action) {
    case 'reset':
      return emptyForm
    case 'consent':
      return { ...state, consent: !state.consent }
    case 'failed':
      return { ...state, failed: true }
    case 'edit':
      return state.preview
        ? { ...emptyForm, title: state.preview.title, text: state.preview.body, editing: true }
        : state
    default:
      if ('preview' in action) return { ...emptyForm, preview: action.preview }
      if ('copied' in action)
        return action.copied === state.preview ? { ...state, copied: action.copied, failed: false } : state
      return { ...state, ...action, failed: false, consent: false }
  }
}
export function canOpen(state: Form) {
  return !!state.preview && state.consent && (!state.preview.long || state.copied === state.preview)
}

/** The visible credit is appended after masking so only the account owner can be mentioned. */
export function creditedReport(preview: Pick<Preview, 'body' | 'title'>, login: string) {
  return { title: preview.title, body: preview.body + '\n\nReported via @' + login, login, consent: true as const }
}
