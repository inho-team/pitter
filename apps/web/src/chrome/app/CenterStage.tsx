import { type AppModel } from './model.js'
import { ChannelHead } from './ChannelHead.js'
import { WorkspaceTabs } from './WorkspaceTabs.js'

export function CenterStage({ model }: { model: AppModel }) {
  return (
    <>
      <main
        data-region="center"
        style={{
          flex: '1 1 560px',
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg)',
        }}
      >
        <ChannelHead model={model} />
        <WorkspaceTabs model={model} />
      </main>
    </>
  )
}
