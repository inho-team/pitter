const formats = {
  png: ['image', 'image/png'],
  jpg: ['image', 'image/jpeg'],
  jpeg: ['image', 'image/jpeg'],
  gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'],
  avif: ['image', 'image/avif'],
  bmp: ['image', 'image/bmp'],
  ico: ['image', 'image/x-icon'],
  svg: ['image', 'image/svg+xml'],
  pdf: ['pdf', 'application/pdf'],
  mp4: ['video', 'video/mp4'],
  m4v: ['video', 'video/mp4'],
  mov: ['video', 'video/quicktime'],
  webm: ['video', 'video/webm'],
  mp3: ['audio', 'audio/mpeg'],
  m4a: ['audio', 'audio/mp4'],
  wav: ['audio', 'audio/wav'],
  ogg: ['audio', 'audio/ogg'],
  flac: ['audio', 'audio/flac'],
  csv: ['sheet', 'text/csv; charset=utf-8'],
  xls: ['sheet', 'application/vnd.ms-excel'],
  xlsx: ['sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  docx: ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  pptx: ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ppt: ['ppt', 'application/vnd.ms-powerpoint'],
  hwpx: ['hwpx', 'application/hwp+zip'],
  hwp: ['hwp', 'application/x-hwp'],
  doc: ['doc', 'application/msword'],
} as const
function format(path: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(formats, ext) ? formats[ext as keyof typeof formats] : undefined
}
export const viewerKind = (path: string) => format(path)?.[0]
export const mediaType = (path: string) => format(path)?.[1] ?? 'application/octet-stream'
export const OFFICE_LIMIT = 20 * 1024 * 1024
export const isOffice = (path: string) =>
  ['sheet', 'docx', 'hwpx', 'pptx', 'doc', 'hwp', 'ppt'].includes(viewerKind(path) ?? '')
export type FileGrant = { token: string; size: number }
