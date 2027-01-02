import { View } from 'react-native'
import { t } from '../../src/i18n'
import { isOpen } from '../../src/state/layout'
import { moreItems } from '../../src/state/menu'
import { useColumns, useGo, useOpened } from '../../src/ui/columns'
import { MeButton } from '../../src/ui/head'
import { Icon } from '../../src/ui/icons'
import { Card, Row, Screen } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'

function Items({ items }: { items: ReturnType<typeof moreItems> }) {
  const colors = useColors()
  const go = useGo()
  const opened = useOpened()
  return (
    <Card>
      {items.map((x, i) => (
        <Row
          key={x.name}
          first={i === 0}
          on={isOpen(opened, x.name)}
          label={`${t(x.title)}, ${t(x.help)}`}
          onPress={() => go(`/${x.name}`)}
        >
          <Icon name={x.icon} color={colors.muted} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text kind="row-title" color="strong">
              {t(x.title)}
            </Text>
            <Text kind="caption" color="muted">
              {t(x.help)}
            </Text>
          </View>
        </Row>
      ))}
    </Card>
  )
}

/** Opens the screens that the bottom tabs or the rail do not show. */
export default function More() {
  const on = useColumns() === 'one' ? 'phone' : 'wide'
  return (
    <Screen brand title={t('tab.more')} action={<MeButton />}>
      <Items items={moreItems(on)} />
    </Screen>
  )
}
