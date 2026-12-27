import { Configure } from '../ChannelSetup.js'
import { SidePanel } from '../SidePanel.js'
import { type AppModel } from './model.js'
import { RightHeader } from './RightHeader.js'
import { RightBody } from './RightBody.js'

export function RightStage({ model }: { model: AppModel }) {
  const { grip, docked, drawer, layout, panels, t, hidePanel, channelSettings, closeChannelSettings } = model
  return (
    <>
      {grip('right')}
      {(docked('right') || drawer === 'right') && (
        <SidePanel
          side="right"
          mode={layout.right}
          open={drawer === 'right'}
          width={panels.widths.right}
          label={t(channelSettings ? 'room.configure' : 'panel.right')}
          onClose={channelSettings ? closeChannelSettings : () => hidePanel('right')}
        >
          {channelSettings ? (
            <Configure
              key={channelSettings.id}
              {...model.roomProps}
              room={channelSettings}
              locations={model.showLocations}
              onClose={closeChannelSettings}
            />
          ) : (
            <>
              <RightHeader model={model} />
              <RightBody model={model} />
            </>
          )}
        </SidePanel>
      )}
    </>
  )
}
