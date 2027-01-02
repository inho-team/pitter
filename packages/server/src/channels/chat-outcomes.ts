import { basename, dirname } from 'node:path'
import {
  ChannelError,
  PaperOrder,
  isVideoJobOver,
  koreanText,
  paperAmounts,
  paperQuantity,
  readQuantity,
  type ChannelMessage,
  type ChannelRun,
  type VideoJob,
} from '@pitter/protocol'
import type { Approvals } from '../shared/approvals.js'

export type ChatOutcomes = {
  approvals: Pick<Approvals, 'wait'>
  video: {
    list(): VideoJob[]
    create(input: { kind: 'render'; episode: string }): VideoJob
    until(id: string, signal: AbortSignal): Promise<VideoJob | undefined>
  }
  /** Both return why the order cannot be recorded, or undefined when it can. */
  paperTrades: {
    refusal(order: Omit<PaperOrder, 'id'>): string | undefined
    add(order: PaperOrder): string | undefined
  }
  revision(episode: string): string
  lang?: (() => 'en' | 'ko') | undefined
}

export function canRoute(run: ChannelRun, msg: ChannelMessage, resume: boolean) {
  return !resume && !run.direct && !msg.author && msg.targets.length === 1
}

export const isOutcomeCommand = (msg: ChannelMessage, run: ChannelRun, resume: boolean) =>
  !resume && !run.direct && msg.author === null && /^\/(?:paper-trade|render-video)(?:\s|$)/i.test(msg.text)

function simulation(text: string) {
  const match = /^\/paper-trade (buy|sell) (\S+) (\S+) (\S+)$/i.exec(text)
  const parsed = PaperOrder.omit({ id: true }).safeParse(
    match && { side: match[1]!.toLowerCase(), symbol: match[2], quantity: readQuantity(match[3]!), price: match[4] },
  )
  if (!parsed.success)
    throw new ChannelError('Enter a side, symbol, quantity and price, like /paper-trade buy DEMO 3 12.30.')
  const order = parsed.data
  const { price, total } = paperAmounts(order)
  const details = order.symbol + ' · ' + paperQuantity(order.quantity) + ' × ' + price + ' = ' + total
  const summary = order.side === 'buy' ? 'Simulate a purchase' : 'Simulate a sale'
  return { order, summary, details }
}

function project(video: ChatOutcomes['video'], name: string) {
  const files = new Set(
    video
      .list()
      .filter((job) => job.kind === 'render' && basename(dirname(job.episode)) === name)
      .map((job) => job.episode),
  )
  const [episode] = files
  if (files.size !== 1 || !episode || /[\p{Cc}\p{Cf}]/u.test(name))
    throw new ChannelError('Choose a unique project folder name from Videos and try again.')
  return episode
}

export async function chatOutcome(
  tools: ChatOutcomes | undefined,
  msg: ChannelMessage,
  run: ChannelRun,
  signal: AbortSignal,
  update: (state: 'waiting' | 'running') => void,
  current: () => ChannelMessage | undefined,
) {
  if (!tools || msg.author !== null || msg.targets.length !== 1 || msg.targets[0] !== run.memberId)
    throw new ChannelError('Send this request to a single bot.')
  const { video, approvals, paperTrades, revision } = tools
  const say = (s: string) => (tools.lang?.() === 'ko' ? koreanText(s) : s)
  const context = () => {
    const live = current()
    if (
      !live ||
      live.author !== null ||
      live.text !== msg.text ||
      live.threadId !== msg.threadId ||
      live.roomId !== msg.roomId ||
      live.targets.length !== 1 ||
      live.targets[0] !== run.memberId
    )
      throw new ChannelError('The request changed. Review it and try again.')
    return [run.id, live.id, live.roomId, live.threadId, run.memberId]
  }
  const approve = async (
    operation: string,
    target: string,
    summary: string,
    impact: string,
    inspect: () => unknown,
  ) => {
    update('waiting')
    const result = await approvals.wait({
      operation,
      channelRunId: run.id,
      target,
      summary: say(summary),
      impact,
      signal,
      inspect: () => [context(), inspect()],
    })
    if (signal.aborted || result !== 'approved')
      throw new ChannelError('The request was not approved. Send a new request to try again.')
    context()
  }
  if (/^\/paper-trade\b/i.test(msg.text)) {
    const { order, summary, details } = simulation(msg.text)
    const refused = paperTrades.refusal(order)
    if (refused) throw new ChannelError(refused)
    await approve('trade.paper', order.symbol, summary, details + '\n' + say('This simulation sends no order.'), () => [
      order.side,
      details,
    ])
    // Holdings may have changed while the request waited for approval.
    const late = paperTrades.add({ ...order, id: run.id })
    if (late) throw new ChannelError(late)
    return say(order.side === 'buy' ? 'Simulated purchase completed' : 'Simulated sale completed') + ' · ' + details
  }
  const name = msg.text.slice('/render-video'.length).trim()
  const episode = project(video, name)
  try {
    const original = revision(episode)
    await approve(
      'video.render',
      name,
      'Render a review copy',
      say('Save a new MP4 in this project without publishing it.'),
      () => [episode, revision(episode)],
    )
    if (revision(episode) !== original || project(video, name) !== episode)
      throw new ChannelError('The project changed. Review it and try again.')
    // Start immediately so a queued job cannot silently pick up later edits.
    if (video.list().some((job) => !isVideoJobOver(job.status)))
      throw new ChannelError('Wait for the current video job to finish and try again.')
    const job = video.create({ kind: 'render', episode })
    run.videoJobId = job.id
    update('running')
    const done = await video.until(job.id, signal)
    if (done?.status === 'canceled') throw new ChannelError('The render was canceled.')
    if (done?.status !== 'done' || !done.outputs?.some((o) => o.name.endsWith('.mp4'))) throw new Error()
    return say('Your review copy is ready. Open Videos to watch it.')
  } catch (error) {
    if (error instanceof ChannelError) throw error
    throw new ChannelError('Could not render the review copy. Check the project in Videos and try again.')
  }
}
