import type { ReactNode } from 'react'
import { FlatList, ScrollView, View, type ViewStyle } from 'react-native'

export type ScreenRow = { key: string; render(): ReactNode }

export function ScreenContent({
  rows,
  children,
  update,
  banner,
  dim,
  style,
  tail,
}: {
  rows?: ScreenRow[] | undefined
  children: ReactNode
  update?: ReactNode
  banner?: ReactNode
  dim?: boolean | undefined
  style?: ViewStyle[]
  tail?: ReactNode
}) {
  const props = {
    contentContainerStyle: style,
    keyboardShouldPersistTaps: 'handled',
    automaticallyAdjustKeyboardInsets: true,
    keyboardDismissMode: 'on-drag',
  } as const
  const opacity = dim ? { opacity: 0.7 } : undefined
  const header = (
    <>
      {update}
      {banner}
      <View style={opacity}>{children}</View>
    </>
  )
  if (!rows) return <ScrollView {...props}>{header}</ScrollView>
  return (
    <FlatList
      {...props}
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={({ item }) => <View style={opacity}>{item.render()}</View>}
      ListHeaderComponent={header}
      ListFooterComponent={tail ? <View style={opacity}>{tail}</View> : undefined}
    />
  )
}

/** Join adjacent virtual cells into one card without mounting the whole section. */
export function cardEdges(index: number, count: number): ViewStyle {
  return {
    ...(index > 0 && { borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0 }),
    ...(index < count - 1 && { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }),
  }
}
