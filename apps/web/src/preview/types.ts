import type { FileGrant } from '@pitter/protocol'
export type Grant = FileGrant & { url: string }
export type PreviewProps = { grant: Grant; path: string; fail: () => void }
