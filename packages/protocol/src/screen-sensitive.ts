// Keep the host-side capture exclusions and the AI hard blocks in sync.
export const MAC_PASSWORDS = [
  'com.1password.*',
  'com.agilebits.*',
  'com.bitwarden.*',
  'com.dashlane.*',
  'com.lastpass.*',
  'com.nordsec.nordpass.*',
  'me.proton.pass.*',
  'com.apple.passwords',
  'com.apple.keychainaccess',
  'org.keepassxc.*',
]
export const MAC_SETTINGS = [
  'com.apple.systempreferences',
  // System windows that ask for permission or a password.
  'com.apple.securityagent',
  'com.apple.usernotificationcenter',
  'com.apple.accessibility.universalaccessauthwarn',
]
export const WINDOWS_PASSWORDS = [
  '1password',
  'bitwarden',
  'dashlane',
  'lastpass',
  'nordpass',
  'proton pass',
  'protonpass',
  'keepassxc',
  'keepass',
]
export const WINDOWS_SETTINGS = ['systemsettings', 'consent', 'credentialuibroker']
export const sensitiveApps = () =>
  [...MAC_PASSWORDS, ...MAC_SETTINGS, ...WINDOWS_PASSWORDS, ...WINDOWS_SETTINGS].map((appId) => ({ appId }))
