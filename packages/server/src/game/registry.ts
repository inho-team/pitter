import { GameEngineCapabilities, GameEngineKind } from '@pitter/protocol'
import type { GameEngineAdapter } from './adapter.js'
export class GameRegistry {
  private readonly adapters = new Map<GameEngineKind, GameEngineAdapter>()
  private readonly enabled: Set<GameEngineKind>
  constructor(enabled: GameEngineKind[] = []) {
    this.enabled = new Set(enabled)
  }
  register(adapter: GameEngineAdapter) {
    const id = GameEngineKind.parse(adapter.id)
    if (!this.enabled.has(id)) throw new Error('Game engine disabled.')
    if (this.adapters.has(id)) throw new Error('Duplicate game engine.')
    GameEngineCapabilities.parse(adapter.capabilities)
    this.adapters.set(id, adapter)
  }
  get(id: GameEngineKind) {
    const adapter = this.adapters.get(id)
    if (!adapter) throw new Error('Game engine disabled.')
    return adapter
  }
}
