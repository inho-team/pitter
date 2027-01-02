export const daemonLink = {
  'daemonLink.add': 'Add a computer with a code',
  'daemonLink.name': 'Computer name',
  'daemonLink.register': 'Add computer',
  'daemonLink.failed': 'Could not add the computer. Check the name and get a new pairing code.',
  'daemonLink.disconnectComputer': 'Disconnect “{name}”? You’ll need a new pairing code to reconnect.',
  'daemonLink.start': 'Connect Pitter background app',
  'daemonLink.code': 'Pairing code',
  'daemonLink.help':
    'Paste the pairing code created by the Pitter background app on that device. A code works only once.',
  'daemonLink.link': 'Connect',
  'daemonLink.connected': 'Pitter terminals connected',
  'daemonLink.connectedScreen': 'Pitter background app connected',
  'daemonLink.connecting': 'Connecting to the Pitter background app…',
  'daemonLink.offline': 'The Pitter background app is not reachable. Retrying…',
  'daemonLink.revoked': 'The Pitter background app no longer accepts this computer. Connect again with a new code.',
  'daemonLink.unlink': 'Disconnect',
  'daemonLink.confirm': 'Disconnect Pitter terminals? They keep running on that device.',
  'daemonLink.confirmScreen': "Disconnect the Pitter background app? You won't be able to view this computer's screen.",
  'daemonLink.confirmYes': 'Yes, disconnect',
  'daemonLink.update': 'Update background app',
  'daemonLink.updateReady': 'Update available',
  'daemonLink.updateHelp':
    'This switches the background app to the version included in this app. Open terminals keep running.',
  'daemonLink.updateHelpScreen':
    'This switches the background app to the version included in this app. The screen you are viewing drops briefly, then reconnects.',
  'daemonLink.updating': 'Updating the background app…',
  'daemonLink.updateFailed': 'The update failed. The current version is still running.',
  'daemonLink.appOlder': 'The background app is newer than the version included in this app. Update the Pitter app.',
  'daemonLink.updateOlder':
    'The background app was not changed because the version included in this app is older. Update the Pitter app.',
  'daemonLink.updateReverted': 'The new version did not start, so the background app went back to the previous one.',
  'daemonLink.updateTimeout': 'Could not confirm that the new version started. Check the status again in a moment.',
  'daemonLink.updateManual':
    'This background app is a different version and cannot be updated from here. Update Pitter on that computer.',
  'daemonLink.updateManualWindows':
    'This background app is a different version and cannot be updated from here. On that computer, open PowerShell and run this command.',
  'daemonLink.updateManualMac':
    'This background app is a different version and cannot be updated from here. On that Mac, open the Terminal app and run this command. It needs Apple silicon.',
  'daemonLink.copyCommand': 'Copy command',
  'daemonLink.commandCopied': 'Command copied.',
  'daemonLink.commandCopyFailed': 'Could not copy. Select the command and copy it yourself.',
  'daemonLink.badCode': 'This is not a Pitter background app pairing code.',
  'daemonLink.notTailnet': 'Only background apps with a tailnet address can be connected.',
  'daemonLink.refused': 'The code is wrong or has expired. Create a new one.',
  'daemonLink.unreachable': 'The Pitter background app is not reachable. Check that it is running on that device.',
} as const
