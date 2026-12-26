import { type AppProps } from './shared.js'
import { useWorkspace } from './useWorkspace.js'
import { useFiles } from './useFiles.js'
import { useDialogs } from './useDialogs.js'
import { usePanels } from './usePanels.js'
import { useOpening } from './useOpening.js'
import { useShortcuts } from './useShortcuts.js'
import { useActivity } from './useActivity.js'
import { useOverview } from './useOverview.js'
import { useHeader } from './useHeader.js'
import { useRoomState } from './useRoomState.js'

export function useAppModel(props: AppProps) {
  const initial = { ...props, lang: props.lang ?? 'en' }
  const workspace = useWorkspace(initial)
  const files = useFiles(workspace)
  const dialogs = useDialogs(files)
  const panels = usePanels(dialogs)
  const opening = useOpening(panels)
  const shortcuts = useShortcuts(opening)
  const activity = useActivity(shortcuts)
  const overview = useOverview(activity)
  const header = useHeader(overview)
  return useRoomState(header)
}
export type AppModel = ReturnType<typeof useAppModel>
