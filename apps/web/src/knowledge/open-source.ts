import type { Range } from './source-text.js'

/** 보고 있는 원문. nonce는 같은 자리를 다시 눌러도 그리로 가게 한다. */
export type OpenSource = { id: string; nonce: number; spot?: Range & { page?: number; row?: number }; quoted: boolean }
