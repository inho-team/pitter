import { isStoreBuild } from './store-build.js'
// Entry point. Each process has one keychain name, so opening with the old name's key is left to a second launch of this app.
import { OPEN_OLD } from './old-key.js'

// Store packages omit the local server tools. Force remote startup before main reads saved preferences.
if (isStoreBuild()) process.env.PITTER_REMOTE = '1'

if (process.env[OPEN_OLD]) await (await import('./open-old.js')).openOld(process.env[OPEN_OLD])
else await import('./main.js')
