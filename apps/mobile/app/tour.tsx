import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { t } from '../src/i18n'
import { Button, Card, Fact, Screen, StatusLabel } from '../src/ui/parts'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

export default function Tour() {
  const [review, setReview] = useState(false)
  const [approved, setApproved] = useState(false)
  const colors = useColors()
  const gap = SIZES['space.4']
  return (
    <Screen back title={t('tour.title')}>
      <View style={{ gap }}>
        <Text color="muted">{t('tour.help')}</Text>
        <Card>
          <Fact first name={t('tour.project')} value="paper-garden" />
          <Fact name={t('tour.branch')} value="fix/empty-search" />
        </Card>
        <Card style={{ padding: gap, gap }}>
          <StatusLabel status={approved ? 'done' : 'need'} text={t(approved ? 'status.done' : 'status.need')} />
          <Text kind="row-title" color="strong">
            {t('tour.task')}
          </Text>
          <Text>{t('tour.request')}</Text>
          <Text color="muted">{t('tour.reply')}</Text>
          {review && (
            <View>
              <Text kind="location">search.ts</Text>
              <Text kind="location" style={{ backgroundColor: colors.diffDel }}>
                - return items
              </Text>
              <Text kind="location" style={{ backgroundColor: colors.diffAdd }}>
                + return []
              </Text>
            </View>
          )}
          <Button label={t(review ? 'tour.hide' : 'tour.review')} onPress={() => setReview(!review)} />
          {approved ? (
            <Text accessibilityLiveRegion="polite">{t('tour.done')}</Text>
          ) : (
            review && <Button kind="primary" label={t('tour.run')} onPress={() => setApproved(true)} />
          )}
        </Card>
        {approved && (
          <Button
            label={t('tour.reset')}
            onPress={() => {
              setApproved(false)
              setReview(false)
            }}
          />
        )}
        <Button
          label={t('tour.exit')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/connect'))}
        />
      </View>
    </Screen>
  )
}
