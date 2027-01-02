import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { dismissalOf, holds, rememberDismissed } from '../state/push'

const TASK = 'pitter-push'

/** Runs for every push, also while the app is in the background or closed. */
TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
  const dismissal = dismissalOf(data)
  if (!dismissal) return Notifications.BackgroundNotificationTaskResult.NoData
  // Remember it first. The notification itself may still be on its way.
  rememberDismissed(dismissal.notificationId)
  const shown = (await Notifications.getPresentedNotificationsAsync()).filter((n) => holds(n, dismissal))
  await Promise.all(shown.map((n) => Notifications.dismissNotificationAsync(n.request.identifier)))
  return Notifications.BackgroundNotificationTaskResult.NewData
})

void Notifications.registerTaskAsync(TASK).catch((e: unknown) =>
  console.info('Notifications read elsewhere stay on this phone', e),
)
