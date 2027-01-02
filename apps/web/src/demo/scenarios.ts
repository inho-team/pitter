import { labels } from '../i18n/demo.ko.js'

type Copy = { ko: string; en: string }
export type Scenario = {
  key: string
  group: Copy
  title: Copy
  description: Copy
  query: Record<string, string>
  viewport: 'desktop' | 'mobile'
}
const copy = (en: keyof typeof labels): Copy => ({ ko: labels[en], en })
const start = copy('Getting started')
const conversation = copy('Conversation')
const decisions = copy('Approvals and questions')
const tasks = copy('Tasks and queue')
const problems = copy('Errors and connection')
const resources = copy('Device care')

function scene(
  key: string,
  group: Copy,
  title: Copy,
  description: Copy,
  viewport: Scenario['viewport'] = 'desktop',
  query: Scenario['query'] = { sessionHost: 'mac', session: 'a1', chat: key === 'empty' ? key : 'demo-' + key },
): Scenario {
  return { key, group, title, description, viewport, query }
}

export const scenarios: readonly Scenario[] = [
  scene('tour', start, copy('30-second tour'), copy('Approve a caption for a sunset video and check your draft.')),
  scene(
    'onboarding',
    start,
    copy('First connection'),
    copy('Read the installation tips and register with a sample name.'),
    'mobile',
    { code: 'ABCD2345' },
  ),
  scene(
    'projects',
    start,
    copy('Project settings'),
    copy('Choose a lead bot for one project, then switch to the other.'),
  ),
  scene('empty', start, copy('New chat'), copy('Send your first message.'), 'mobile'),
  scene('empty-list', start, copy('Empty bot list'), copy('Find where to add your first bot.'), 'mobile', {
    chat: 'demo-empty-list',
  }),
  scene('loading', start, copy('Opening a chat'), copy('See the connection notice before messages appear.')),
  scene('stream', conversation, copy('Long reply'), copy('Inspect the table and code as the reply arrives.')),
  scene(
    'stream-mobile',
    conversation,
    copy('Long reply on a phone'),
    copy('Swipe across the table and code.'),
    'mobile',
  ),
  scene(
    'changes',
    conversation,
    copy('Changes and pull request'),
    copy('Review two file changes, their summary and the pull request link.'),
  ),
  scene('approval', decisions, copy('Approve an edit'), copy('Decide whether to allow a file edit.')),
  scene('sensitive', decisions, copy('Confirm deletion'), copy('Review what cannot be recovered before deciding.')),
  scene(
    'reject',
    decisions,
    copy('Decline and redirect'),
    copy('Decline the request and type an alternative.'),
    'mobile',
  ),
  scene(
    'questions',
    decisions,
    copy('Step-by-step questions'),
    copy('Choose the audience and format for a guide.'),
    'mobile',
  ),
  scene('subagent', tasks, copy('Delegated review'), copy('Expand the review assigned to another bot.')),
  scene('background', tasks, copy('Background task'), copy('Inspect or stop a running check.')),
  scene('queue', tasks, copy('Edit the queue'), copy('Edit or reorder queued messages.')),
  scene(
    'interrupt',
    tasks,
    copy('Interrupt a task'),
    copy('Stop the task and review the remaining requests.'),
    'mobile',
  ),
  scene('usage-limit', tasks, copy('Usage limit'), copy('Check why work paused and try again.')),
  scene('error', problems, copy('Failed check'), copy('Expand the failed check to see what went wrong.')),
  scene('offline', problems, copy('Offline'), copy('Read the connection notice and retry.'), 'mobile', {}),
  scene(
    'reconnecting',
    problems,
    copy('Reconnecting'),
    copy('See what happens to the chat when the connection drops.'),
  ),
  scene('permission', problems, copy('Access denied'), copy('See which file was blocked and how to request access.')),
  scene('cleanup', resources, copy('Free up space'), copy('Review cleanup candidates and space savings.'), 'desktop', {
    tidy: '1',
    chat: 'demo-cleanup',
    sessionHost: 'mac',
    session: 'a1',
  }),
  scene('resources', resources, copy('Memory warning'), copy('Check which task to stop when memory is low.')),
]
