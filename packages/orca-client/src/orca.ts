export { parsePluginGitInstallInput } from 'orca-source/shared/plugins/installation/plugin-git-install-input'
export { getAutomationScheduleInputError } from 'orca-source/shared/automations/scheduling/automation-schedule-parsing'
// The single entry point for client code taken from the pinned orca (MIT) archive. See NOTICE.md.
export { sendRemoteRuntimeRequestOnSocket } from 'orca-source/shared/remote-runtime/requests/remote-runtime-request-socket'
export { subscribeRemoteRuntimeTransport } from 'orca-source/shared/remote-runtime/requests/remote-runtime-subscription-transport'
export { parsePairingCode } from 'orca-source/shared/remote-runtime/pairing/pairing'
export { exchangeRemotePairingTicket } from 'orca-source/shared/remote-runtime/pairing/remote-pairing-ticket-exchange'
export { pairedRuntimeConnectionFromOffer } from 'orca-source/shared/remote-runtime/pairing/paired-runtime-connection'
export type { PairedRuntimeConnection } from 'orca-source/shared/remote-runtime/pairing/paired-runtime-connection'
export type { RuntimeRpcResponse } from 'orca-source/shared/remote-runtime/rpc/runtime-rpc-envelope'
export type { RemoteRuntimeTransportSubscription } from 'orca-source/shared/remote-runtime/requests/remote-runtime-subscription-contract'
export { configureRemoteRuntimeE2EEV2HostLatch } from 'orca-source/shared/remote-runtime/e2ee/node/remote-runtime-e2ee-v2-host-latch'
export {
  decodeTerminalStreamFrame,
  decodeTerminalStreamText,
  TerminalStreamOpcode,
} from 'orca-source/shared/terminal/stream/terminal-stream-protocol'
export { structuredAgentSessionCreateParams } from 'orca-source/shared/agent-session/lifecycle/operations/structured-agent-session-create'
export {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint,
} from 'orca-source/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
export {
  agentSessionSendBodyFingerprint,
  structuredAgentSessionMessageSendMutation,
} from 'orca-source/shared/agent-session/requests/structured-agent-session-send-mutation'
export { typeAgentTuiCommand } from 'orca-source/shared/agent-launch/startup/agent-tui-command-typing'
export { getAgentSlashCommands } from 'orca-source/shared/native-chat/input/commands/native-chat-slash-commands'
export { recognizeAgentProcess } from 'orca-source/shared/agent-status/process/agent-process-recognition'
// Tunnel (network.portForward) client surface. Kept in the same bundle so that module state is not split.
export { BrowserNetworkTunnelClient } from 'orca-source/main/browser/network/tunnels/browser-network-tunnel-client'
export {
  BROWSER_NETWORK_TUNNEL_LEGACY_FLOW_CONTROL,
  BROWSER_NETWORK_TUNNEL_WINDOW_V2_FLOW_CONTROL,
} from 'orca-source/main/browser/network/tunnels/browser-network-tunnel-stream-state'
export { pipeUpstreamToClient } from 'orca-source/main/browser/network/tunnels/remote-browser-socks-upstream'
export { BROWSER_NETWORK_TUNNEL_WINDOW_V2_CAPABILITY } from 'orca-source/shared/browser/runtime/browser-runtime-capabilities'
export { NETWORK_PORT_FORWARD_RUNTIME_CAPABILITY } from 'orca-source/shared/remote-runtime/protocol/workspace-ports-runtime-capabilities'
export { BrowserNetworkTunnelEvent } from 'orca-source/shared/browser/client-hosting/browser-client-host-protocol'
// Android screen (scrcpy v2.4): video parser, control message encoder, SPS size reader
export { RelayFrameBuffer } from 'orca-source/shared/remote-runtime/relay/relay-frame-buffer'
export {
  parseScrcpyVideoFrames,
  parseScrcpyVideoMeta,
} from 'orca-source/main/emulator/android/scrcpy-video-frame-parser'
export { encodeInjectKeycode, encodeInjectTouchEvent } from 'orca-source/main/emulator/android/scrcpy-control-protocol'
// Sending text, keys and touches in one queue (non-English text is pasted through the device clipboard), and reading text copied on the device
export {
  sendScrcpyHidKey,
  sendScrcpyInOrder,
  sendScrcpyText,
} from 'orca-source/main/emulator/android/scrcpy-input-queue'
export { ScrcpyDeviceClipboard } from 'orca-source/main/emulator/android/scrcpy-device-clipboard'
// Keys that give the same character on a US keyboard are pressed on the keyboard attached to the device (UHID).
export { isUSKeyboardText, usKeyboardUsageForKey } from 'orca-source/shared/emulator/emulator-keyboard-frame'
// H.264 for the iOS screen (serve-sim /stream.avcc)
export { AvccFrameParser } from 'orca-source/main/emulator/avcc-frame-parser'
export { parseH264SpsPictureSize } from 'orca-source/main/emulator/android/h264-sps-picture-size'
// Chat visuals: reading visual lines in an answer, reading local images inside a visual and filling them in
export {
  isPendingNativeChatVisualDirectiveTail,
  NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE,
  parseNativeChatVisualDirectiveLine,
} from 'orca-source/shared/native-chat/visuals/native-chat-visual-directive'
export {
  composeNativeChatVisualPage,
  readNativeChatVisualImages,
} from 'orca-source/shared/native-chat/visuals/native-chat-visual-image-loading'
export {
  extractNativeChatVisualStaticLinks,
  findNativeChatVisualImageRefs,
} from 'orca-source/shared/native-chat/visuals/native-chat-visual-images'
// Computer control: splitting window element text into lines
export { parseComputerTreeText } from 'orca-source/shared/computer/computer-use-tree-text'
// Saving files: signature that tells whether the file changed after it was read
export {
  getDiskBaselineSignature,
  getWrittenContentDiskSignature,
} from 'orca-source/shared/file-write/disk-baseline-signature'
// Content search: splitting a matching line into before, match and after
export { searchMatchLineParts } from 'orca-source/shared/file-search/search-match-line-parts'
export { TUI_AGENT_DISPLAY_NAMES } from 'orca-source/shared/agent-launch/catalog/tui-agent-display-names'
export { supportsTerminalAgentQuickCommand } from 'orca-source/shared/terminal/quick-commands/terminal-quick-commands'
export { TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES } from 'orca-source/shared/terminal/quick-commands/terminal-quick-command-capabilities'
export { agentPermissionChoices } from 'orca-source/shared/agent-launch/permissions/tui-agent-permission-choice'
export { getAgentSessionOptionLaunchCatalog } from 'orca-source/shared/agent-session/options/agent-session-option-catalog'
export { sourceControlActionOptions } from 'orca-source/shared/source-control/ai/recipes/source-control-action-options'
export {
  agentPickerEntryOptions,
  agentPickerModels,
  withComposedParts,
} from 'orca-source/shared/agent-launch/picker/agent-launch-picker-catalog'
export {
  getTaskEligibleRepos,
  getInitialTaskRepoSelection,
  getTaskProjectPickerGroups,
} from 'orca-source/shared/work-items/task-repo-selection'
export { getRepoExecutionHostId } from 'orca-source/shared/execution-host/execution-host'
export {
  getCommitMessageAgentCapability,
  getCommitMessageModel,
  listCommitMessageAgentIds,
  isNamingOnlyTextAgent,
} from 'orca-source/shared/source-control/ai/generation/commit-message-agent-spec'
export { saveSourceControlAiActionModelChoice } from 'orca-source/shared/source-control/ai/settings/source-control-ai-action-model-choice'
export { getRepoCommitMessageModelDiscoveryHostKey } from 'orca-source/shared/source-control/ai/generation/commit-message-host-key'
export { normalizeCustomWorktreeVisibilitySources } from 'orca-source/shared/worktree/visibility/visibility-sources'
export { sanitizeRepoIcon } from 'orca-source/shared/repository/appearance/repo-icon'

import { itemBlocks } from 'orca-source/shared/agent-session/view/structured-agent-session-item-blocks'
import { buildEditSummaries } from 'orca-source/shared/native-chat/tools/native-chat-edit-cards'
import { companionDiffCallId } from 'orca-source/shared/native-chat/tools/native-chat-companion-diff'
import { nativeChatTurnOpenedPullRequests } from 'orca-source/shared/native-chat/tools/native-chat-opened-pull-requests'

/** Extracts only the changes and created results Orca displays, before a long input is shortened to one line. */
export function journalActivity(item: Parameters<typeof itemBlocks>[0]) {
  const row = itemBlocks(item)
  if (!row) return
  const edits = []
  for (const [call, edit] of buildEditSummaries(row.blocks)) {
    const owner = companionDiffCallId(call)
    for (const file of edit.files) {
      edits.push({
        path: file.path,
        added: file.added,
        removed: file.removed,
        ...(file.oldPath ? { oldPath: file.oldPath } : {}),
        ...(file.changeKind === 'deleted' ? { deleted: true } : {}),
        ...(file.truncated || (item.body.kind === 'diff' && item.body.patch.truncated) ? { partial: true } : {}),
        ...(owner ? { owner } : call.callId ? { callId: call.callId } : {}),
      })
    }
  }
  const message = { ...row, id: item.itemId, timestamp: null, source: 'transcript' as const }
  const opened = nativeChatTurnOpenedPullRequests([message], ['row'])
    .byTurn.get('row')
    ?.map(({ provider, url, number }) => ({ provider, url, number }))
  if (edits.length || opened?.length)
    return { ...(edits.length ? { edits } : {}), ...(opened?.length ? { opened } : {}) }
}

export { resolveNewChatPermissionForSettings } from 'orca-source/shared/agent-launch/permissions/agent-chat-permission-mode'
export { PERMISSION_CHOICE_AGENTS } from 'orca-source/shared/agent-launch/permissions/tui-agent-permission-choice'
export { AGENT_SESSION_PERMISSION_OWN_RUNTIME_CAPABILITY } from 'orca-source/shared/agent-session/options/permissions/agent-session-permission-modes-capability'
export { stripSentImagePromptMarkers } from 'orca-source/shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
export { agentImagePastePath } from 'orca-source/shared/native-chat/input/composer/agent-image-paste-path'
export { agentImagePasteWrites } from 'orca-source/shared/native-chat/input/composer/agent-image-paste'
export { buildNativeChatImagePasteBytes } from 'orca-source/shared/native-chat/input/composer/native-chat-paste-bytes'
