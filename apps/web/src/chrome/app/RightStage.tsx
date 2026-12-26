import { SidePanel } from '../SidePanel.js'
import { type AppModel } from './model.js'
import { RightHeader } from './RightHeader.js'
import { RightBody } from './RightBody.js'

export function RightStage({ model }: { model: AppModel }) {
  const { grip, docked, drawer, layout, panels, t, hidePanel } = model
  return (
    <>
      {grip('right')}
      {(docked('right') || drawer === 'right') && (
        <SidePanel
          side="right"
          mode={layout.right}
          open={drawer === 'right'}
          width={panels.widths.right}
          label={t('panel.right')}
          onClose={() => hidePanel('right')}
        >
          <RightHeader model={model} />
          <RightBody model={model} />
        </SidePanel>
      )}
    </>
  )
}
