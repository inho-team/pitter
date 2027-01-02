/** What to say for each way that linking or updating a background app fails. */
export const DAEMON_REASONS = {
  daemon_bad_code: 'daemonLink.badCode',
  daemon_not_tailnet: 'daemonLink.notTailnet',
  daemon_refused: 'daemonLink.refused',
  daemon_unreachable: 'daemonLink.unreachable',
  daemon_update_failed: 'daemonLink.updateFailed',
  daemon_update_reverted: 'daemonLink.updateReverted',
  daemon_update_timeout: 'daemonLink.updateTimeout',
  daemon_update_older: 'daemonLink.updateOlder',
} as const
