import { openStore } from '../src/storage/store.js'
import { TeamRuns } from '../src/tasks/team-runs.js'

const [, , dir, id, member] = process.argv
if (!dir || !id || !member || !process.send) throw Error('Missing team claim fixture inputs.')
const db = openStore(dir)
const runs = new TeamRuns(db, async () => {})
process.once('message', () => {
  try {
    runs.apply('h', member, { op: 'claim', id, task: 1 })
    process.send?.('claimed')
  } catch (error) {
    process.send?.(error instanceof Error ? error.message : String(error))
  } finally {
    db.close()
    process.disconnect()
  }
})
process.send('ready')
