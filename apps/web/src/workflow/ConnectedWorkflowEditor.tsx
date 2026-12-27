import type { ComponentProps } from 'react'
import type { PitterStore } from '../api/store.js'
import type { DagControls } from './DagPanel.js'
import { WorkflowEditor } from './WorkflowEditor.js'
type Props = Pick<
  ComponentProps<typeof WorkflowEditor>,
  'workflow' | 'spaces' | 'request' | 'processes' | 'runs' | 'teams' | 'members' | 'onClose' | 'onTicket' | 'runLinks'
> &
  Pick<DagControls, 'agents' | 'open'> & { store: PitterStore }
export function ConnectedWorkflowEditor({ store, agents, open, ...props }: Props) {
  const flow = props.workflow
  const dag = store.dag && {
    ...store.dag,
    agents,
    open: (s: Parameters<DagControls['open']>[0]) => {
      props.onClose()
      open(s)
    },
  }
  return (
    <WorkflowEditor
      {...props}
      tickets={store.get().tickets}
      initialRun={store.get().editor?.runId}
      {...(dag ? { dag } : {})}
      propose={store.client.channels.draft}
      onSelectProcess={store.selectProcess}
      onCreateProcess={(input) => store.addProcess(flow.scope, flow.ownerId, input)}
      onRemoveProcess={() => store.removeProcess(flow.id)}
      onSave={(input) => store.saveWorkflow(flow.id, input)}
      onOn={(on) => store.setWorkflowOn(flow.id, on)}
      onRun={() => store.runWorkflow(flow.id)}
      onDecide={store.decideRun}
      onCancelRun={store.cancelRun}
      onOwner={(scope, id) => void store.openWorkflow(scope, id).catch(() => {})}
    />
  )
}
