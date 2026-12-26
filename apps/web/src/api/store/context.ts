import type { StoreActions } from './actions.js'
import { type StoreState } from './state.js'
import { type StoreData } from './data.js'
import { type StoreTools } from './tools.js'

export type StoreContext = StoreState & StoreData & StoreTools & { actions: () => StoreActions }
