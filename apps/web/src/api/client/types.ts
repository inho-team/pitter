import type { DebugRequest, DebugReply } from '@pitter/protocol'
import type { HostsClient } from './hosts-types.js'
import type { FilesClient } from './files-types.js'
import type { PreferencesClient } from './preferences-types.js'
import type { ServicesClient } from './services-types.js'
export type { DeviceHandlers, DeviceConnection, ScreenHandlers, ScreenConnection } from '@pitter/app-core/streams'

export type { BrowserScreenHandlers, BrowserScreenConnection } from './preferences-types.js'
/** How the screen talks to the Pitter server. The screen does not know orca formats. */
export interface PitterClient extends HostsClient, FilesClient, PreferencesClient, ServicesClient {
  debug?: (request: DebugRequest) => Promise<DebugReply>
}
