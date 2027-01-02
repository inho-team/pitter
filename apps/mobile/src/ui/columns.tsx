import { router, useNavigationContainerRef, useRootNavigationState, type Href } from 'expo-router'
import { createContext, useContext, type ReactNode } from 'react'
import { Platform } from 'react-native'
import { SafeAreaInsetsContext, useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context'
import { placeOf, withTickets, type Columns, type Nav, type Place } from '../state/layout'
import type { List } from '../state/menu'
import { Blank } from './blank'

const StripHeight = createContext(0)
export const StripProvider = StripHeight.Provider
export const useStripHeight = () => useContext(StripHeight)

const Layout = createContext<Columns>('one')
export const ColumnsProvider = Layout.Provider

/** The current layout. Before connecting there is no rail, so it is one screen at any width. */
export const useColumns = (): Columns => useContext(Layout)
export const useEdge = () => (useColumns() === 'one' ? 16 : 20)

export const usePlace = (): Place => placeOf(useRootNavigationState() as Nav | undefined)

/** The safe area of the whole window. The margin inside a column is what is left after the rail and the top strip have avoided it. */
const WindowInsets = createContext<EdgeInsets | undefined>(undefined)
export const WindowInsetsProvider = WindowInsets.Provider

/** Used in dialogs (Modal) that cover the whole window. */
export function useWindowInsets(): EdgeInsets {
  const near = useSafeAreaInsets()
  return useContext(WindowInsets) ?? near
}

/** Whether this is inside the left list column. */
const Side = createContext(false)
export const useSide = () => useContext(Side)
/** Whether this is the first screen of the work area. Only an empty screen lies behind it, so the back button is hidden. */
const First = createContext(false)
export const useFirst = () => useContext(First)

/** The list column. Its rows replace what is in the work area. */
export function SidePane({ children }: { children: ReactNode }) {
  const insets = useWindowInsets()
  return (
    <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0, left: 0, right: 0 }}>
      <Side.Provider value={true}>{children}</Side.Provider>
    </SafeAreaInsetsContext.Provider>
  )
}

/** One screen in the work area column. */
export function WorkPane({ id, modal, children }: { id: string; modal: boolean; children: ReactNode }) {
  const insets = useWindowInsets()
  const columns = useColumns()
  const { open, ticketsKey } = usePlace()
  const split = columns === 'split'
  // An iOS sheet floats separately above the window. Everything else is inside the rail and the top strip.
  const sheet = modal && Platform.OS === 'ios'
  const height = useStripHeight()
  const top = height || columns !== 'one' ? 0 : insets.top
  const left = columns !== 'one' ? 0 : insets.left
  return (
    <SafeAreaInsetsContext.Provider value={sheet ? insets : { ...insets, top, left }}>
      <StripProvider value={sheet ? 0 : height}>
        <First.Provider value={split && open?.key === id}>
          {/* The list column already shows Tickets. */}
          {split && ticketsKey === id ? <Blank /> : children}
        </First.Provider>
      </StripProvider>
    </SafeAreaInsetsContext.Provider>
  )
}

/** Opens the screen chosen in the list. From the list column, it closes the open screen and opens in its place. */
export function useGo(): (href: Href) => void {
  const side = useSide()
  const { depth } = usePlace()
  return (href) => {
    if (side && depth > 0 && router.canDismiss()) router.dismiss(depth)
    router.push(href)
  }
}

/** Returns the open screen, only in the list column, so that its row shows in the selected color. */
export function useOpened(): Place['open'] {
  const side = useSide()
  const { open } = usePlace()
  return side ? open : undefined
}

/** Switches lists. With three columns only the list changes; otherwise the open screen closes and the list shows. */
export function useShowTab(): (list: List) => void {
  const place = usePlace()
  const navigation = useNavigationContainerRef()
  const split = useColumns() === 'split'
  return (list) => {
    if (!split && list === 'tickets') return router.push('/tickets')
    if (list !== 'tickets' && !place.tabsKey) return router.navigate(list === 'index' ? '/' : `/${list}`)
    const stack = split && withTickets(place, list === 'tickets')
    if (stack) navigation.current?.dispatch({ type: 'RESET', payload: stack, target: stack.key })
    if (list === 'tickets') return
    navigation.current?.dispatch({ type: 'JUMP_TO', payload: { name: list }, target: place.tabsKey })
    if (!split && router.canDismiss()) router.dismissAll()
  }
}
