import { localIdentity } from '../src/hosts/local-identity.js'
import { openStore } from '../src/storage/store.js'

const store = openStore(process.argv[2]!)
process.once('message', () => {
  try {
    process.send?.(localIdentity(store))
  } finally {
    store.close()
    process.disconnect()
  }
})
process.send?.('ready')
