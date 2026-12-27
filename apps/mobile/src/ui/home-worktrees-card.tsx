import { useState } from 'react'
import { t } from '../i18n'
import { setHomeWorktrees, useHomeWorktrees } from '../state/home-worktrees'
import { Check } from './field'
import { Card, SectionTitle } from './parts'
import { Text } from './theme'

export function HomeWorktreesCard() {
  const on = useHomeWorktrees()
  const [failed, setFailed] = useState(false)
  function toggle() {
    try {
      setHomeWorktrees(!on)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  return (
    <>
      <SectionTitle>{t('settings.advanced')}</SectionTitle>
      <Card>
        <Check first label={t('settings.homeWorktrees')} on={on} onPress={toggle} />
        {failed && (
          <Text color="need" accessibilityRole="alert">
            {t('settings.homeWorktreesFailed')}
          </Text>
        )}
      </Card>
    </>
  )
}
