// Frame for chat visuals that runs in the browser. Taken from the pinned orca (MIT) archive. See NOTICE.md.
// scripts/bundle.mjs bundles it into out/visual-frame.mjs. Bundling fails if it pulls in node: modules or external packages.
export {
  buildNativeChatVisualDocument,
  nativeChatVisualThemeMessage,
  newNativeChatVisualChannel,
  readNativeChatVisualFrameMessage,
} from 'orca-source/shared/native-chat/visuals/native-chat-visual-shell'
export { createNativeChatVisualHeightGovernor } from 'orca-source/shared/native-chat/visuals/native-chat-visual-height-governor'
