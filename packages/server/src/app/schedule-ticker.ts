import { AssistantTriggers } from '../schedule/assistant-triggers.js'
import type { WorkflowEngine } from '../workflows/workflow-engine.js'
import type { Alerter } from '../remote/alerts.js'
import type { SettingsStore } from '../storage/assistant-rules.js'
import type { BriefingSources } from '../schedule/briefing.js'
import { remind } from '../schedule/schedule.js'

export function scheduleTicker(
  store: SettingsStore,
  runner: WorkflowEngine,
  alerter: Alerter,
  sources: BriefingSources & Omit<ConstructorParameters<typeof AssistantTriggers>[0], 'attention'>,
) {
  const triggers = new AssistantTriggers({ ...sources, attention: alerter.attention })
  const controller = new AbortController()
  const ticker = setInterval(() => {
    runner.tick(Date.now())
    remind(
      store,
      new Date(),
      (text, kind, counts) => alerter.onNotice(text, kind, counts),
      (item) =>
        item.memberId
          ? runner.startCalendarAgent({ ...item, id: item.id!, memberId: item.memberId })
          : runner.startScheduled(
              item.workflowId!,
              item.ticketId,
              item.id!,
              item.time,
              [item.title, item.note].filter(Boolean).join('\n'),
            ),
      { calendar: sources.calendar, mail: sources.mail, signal: controller.signal },
      triggers,
    )
  }, 15_000)
  ticker.unref()
  return () => {
    clearInterval(ticker)
    controller.abort()
    triggers.close()
  }
}
