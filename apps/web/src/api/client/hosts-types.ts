import type { DeviceHandlers, DeviceConnection, ScreenHandlers, ScreenConnection } from '@pitter/app-core/streams'
import type {
  AdminLockStatus,
  AssistantAccess,
  AssistantApprovalCode,
  AssistantConnectionAdded,
  AssistantConnectionInput,
  CliDevice,
  CliInstall,
  CliUpdates,
  MachinePorts,
  MachineResources,
  RunCliUpdateResult,
  StopPortRequest,
  StopPortResult,
  ClientMessage,
  DeviceListResponse,
  DeviceOpenResponse,
  DeviceSummary,
  HostComputer,
  HostComputerOff,
  HostSummary,
  LogChunk,
  LogRequest,
  PairCode,
  PasskeyAssertion,
  PasskeyCreated,
  PasskeyOptions,
  RemoteSettingsPatch,
  CloudflarePatch,
  CloudflareStatus,
  RemoteStatus,
  ServerMessage,
  TreeRepo,
  UnlockStatus,
  WhoAmI,
} from '@pitter/protocol'
import { type UnlockGate } from '../../admin/unlock.js'

export type PeerStatus = {
  setupUntil?: number
  notified?: boolean
  peers: { id: string; name: string; offline?: boolean; last?: number; sharingPhone?: boolean; phoneReady?: boolean }[]
  projects?: { id: string; computer: string; repos: { name: string; group?: string }[] }[]
  conflicts: { kind: string; id: string; label: string; field: string; values: unknown[]; deleted: boolean }[]
}
export type PeerApi = {
  status(): Promise<PeerStatus>
  phone?(id: string, enabled: boolean): Promise<PeerStatus>
  group(enabled: boolean): Promise<PeerStatus>
  invite(): Promise<{ invite: { address: string; id: string; code: string }; expiresAt: number }>
  join(offer: unknown): Promise<PeerStatus>
  remove(id: string): Promise<PeerStatus>
}
export interface HostsClient {
  dispose?(): void
  listHosts(): Promise<HostSummary[]>
  tree(hostId: string): Promise<TreeRepo[]>
  recheckAgents?(id: string): Promise<void>
  /** Attaches and detaches the Pitter daemon on a device. */
  daemon: {
    register(name: string, code: string): Promise<HostSummary>
    link(hostId: string, code: string): Promise<void>
    unlink(hostId: string): Promise<void>
    /** Switches to the version bundled with this app and waits until it reconnects. */
    update(hostId: string): Promise<void>
    /** Turns screen viewing on or off for that device's daemon. The changed state arrives in the device summary. */
    setScreen(hostId: string, enabled: boolean): Promise<void>
  }
  /** Mac window: sets the remote admin PIN and unlocks locked-out devices. */
  adminLock: {
    status(): Promise<AdminLockStatus>
    setPin(pin: string, currentPin?: string): Promise<AdminLockStatus>
    clearPin(): Promise<AdminLockStatus>
    reset(deviceId: string): Promise<AdminLockStatus>
  }
  /** Device: releases the remote admin lock. gate asks when an admin request is blocked. */
  unlock: {
    gate: UnlockGate
    status(): Promise<UnlockStatus>
    /** If correct, leaves the unlock token in gate. */
    pin(pin: string): Promise<void>
    /** The challenge for a passkey (Face ID, fingerprint). create is only available after unlocking. */
    passkeyOptions(kind: 'get' | 'create'): Promise<PasskeyOptions>
    /** If correct, leaves the unlock token in gate. */
    passkey(a: PasskeyAssertion): Promise<void>
    registerPasskey(c: PasskeyCreated): Promise<void>
  }
  /** Other devices that use the pitter command. With quiet, does not prompt even when locked (for repeated reads). */
  cliDevices: {
    list(opts?: { quiet?: boolean }): Promise<CliDevice[]>
    /** Creates the install command to run on that device. */
    install(hostId: string): Promise<CliInstall>
    /** Allows sending, waiting and reading in existing chats on other computers. */
    setOtherChats(hostId: string, on: boolean): Promise<void>
    /** Lets it start agents and use terminals beyond its own device. */
    setEverywhere(hostId: string, on: boolean): Promise<void>
    revoke(hostId: string): Promise<void>
  }
  /** Assistants such as Pickle that hand work to bots from outside. */
  assistants: {
    status(opts?: { quiet?: boolean }): Promise<AssistantAccess>
    enable(on: boolean): Promise<AssistantAccess>
    connect(input: AssistantConnectionInput): Promise<AssistantConnectionAdded>
    /** The code to type on the approval page of an assistant that signs in without a key. */
    code(id: string): Promise<AssistantApprovalCode>
    disconnect(id: string): Promise<void>
  }
  /** App control: answers cards and stops. The changed list arrives as computer.changed. The admin lock applies to per-device settings. */
  computer: {
    policies?(hostId: string): Promise<import('@pitter/protocol').ComputerPolicies>
    policy?(hostId: string, change: import('@pitter/protocol').ComputerPolicyChange): Promise<void>
    timeline?: {
      page(
        chat: import('@pitter/protocol').TimelineChat,
        limit: number,
      ): Promise<import('@pitter/protocol').TimelinePage>
      clear(chat?: import('@pitter/protocol').TimelineChat): Promise<void>
      retain(hostId: string, days: number): Promise<void>
      clean(): Promise<void>
    }
    global(action: 'pause' | 'resume'): Promise<void>
    answer(askId: string, allow: boolean): Promise<void>
    /** Turns a refusal into permission. */
    permit(useId: string): Promise<void>
    /** Ends all permissions and requests of that chat. */
    stop(chat: { hostId: string; sessionId: string }): Promise<void>
    status(hostId: string): Promise<HostComputer>
    enable(hostId: string): Promise<HostComputer>
    disable(hostId: string): Promise<HostComputerOff>
  }
  send(message: ClientMessage): void
  onMessage(listener: (message: ServerMessage) => void): () => void
  retryConnection?(): void
  onDisconnect?(cb: () => void): () => void
  /** When the server WebSocket drops and reopens (the server's new session has no attached terminals). */
  onReconnect(cb: () => void): () => void
  /** Whether this screen is the local Mac's window (local) or a registered device (device). */
  whoami(): Promise<WhoAmI>
  /** Remote access settings. */
  remote: {
    execution?: import('./execution.js').ExecutionApi
    peers?: PeerApi
    status(): Promise<RemoteStatus>
    patch(p: RemoteSettingsPatch): Promise<RemoteStatus>
    practice(lang: 'en' | 'ko'): Promise<{ ok: boolean }>
    code(route?: 'tailscale' | 'cloudflare'): Promise<PairCode>
    restrict?(id: string, restricted: boolean): Promise<void>
    devices(): Promise<DeviceSummary[]>
    revoke(id: string): Promise<void>
    /** Publishing through Cloudflare Tunnel + Access. */
    cloudflare(opts?: { quiet?: boolean }): Promise<CloudflareStatus>
    patchCloudflare(p: CloudflarePatch): Promise<CloudflareStatus>
  }
  /** Simulators and emulators (device pane). The device id is `<platform>:<orca device id>`. */
  devices: {
    list(hostId: string): Promise<DeviceListResponse>
    /** Opens a screen session (startup continues in the background and the result arrives as device WS state). */
    open(hostId: string, deviceId: string, opts: { phone?: boolean }): Promise<DeviceOpenResponse>
    shutdown(hostId: string, deviceId: string): Promise<void>
    connect(session: string, handlers: DeviceHandlers): DeviceConnection
  }
  /** A device's computer screen (screen tab). The close codes are SCREEN_CLOSE. */
  screen: {
    connect(hostId: string, handlers: ScreenHandlers): ScreenConnection
  }
  /** Git for the selected worktree (Git panel, mobile Changes). */
  /** Recent lines for the log tab. Read only from this computer's window. */
  logs: { read(req: LogRequest): Promise<LogChunk> }
  /** Device information for the status bar. Quitting and updating require unlocking on external devices. */
  machine: {
    ports(hostId: string): Promise<MachinePorts>
    stopPort(hostId: string, a: StopPortRequest): Promise<StopPortResult>
    resources(hostId: string): Promise<MachineResources>
    updates(hostId: string): Promise<CliUpdates>
    runUpdate(hostId: string, agent: string): Promise<RunCliUpdateResult>
  }
}
