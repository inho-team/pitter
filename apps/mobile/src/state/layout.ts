/** The layout for wide screens (section 5 of DESIGN.md). Decides how to split the width and what is open now. */

import { SIZES } from '../ui/tokens'
import { TABS, type List, type Tab } from './menu'

/** one is bottom tabs with one screen, and split is rail, list and work area. */
export type Columns = 'one' | 'split'

export const columnsOf = (width: number, height: number): Columns =>
  Math.min(width, height) < 600 || width < 700 ? 'one' : 'split'

/** A list of 320 from 800 wide still leaves the work area as wide as a phone. */
export const listWidth = (width: number): number => SIZES[width < 800 ? 'size.list.narrow' : 'size.list']

interface Route {
  key?: string | undefined
  name: string
  params?: object | undefined
  state?: Nav | undefined
}
/** The part of the router state we use. Some values are empty before the screen is up. */
export interface Nav {
  key?: string | undefined
  index?: number | undefined
  routes: readonly Route[]
}

export interface Place {
  /** Where to send tab navigation. undefined if there is no tab screen yet. */
  tabsKey?: string | undefined
  /** The list for the list column. Tickets is a screen above the tabs, so that a phone can go back from it. */
  list: List
  /** The Tickets screen behind the open ones, when it is the list. */
  ticketsKey?: string | undefined
  /** The stack that holds the tabs and the screens above them. */
  stack?: Nav | undefined
  /** The first screen opened above the list. It does not change when going deeper inside it. */
  open?: { key?: string | undefined; name: string; params: Record<string, unknown> } | undefined
  /** How many screens are open above the list. */
  depth: number
}

/** Where the tabs are in the stack. -1 if a link opened the app on a screen with no tabs under it. */
const tabsAt = (routes: readonly Route[]) => routes.findIndex((r) => r.name === '(tabs)')

function tabOf(tabs: Nav | undefined): Tab {
  const name = tabs?.routes[tabs.index ?? 0]?.name
  return TABS.find((x) => x.name === name)?.name ?? 'index'
}

export function placeOf(root: Nav | undefined): Place {
  const stack = root?.routes[root.index ?? 0]?.state ?? root
  const routes = stack?.routes ?? []
  const at = tabsAt(routes)
  const tabs = routes[at]?.state
  const next = routes[at + 1]
  // One room's tickets belong to that room, so they open in the work area.
  const tickets = next?.name === 'tickets' && !(next.params && 'roomId' in next.params) ? next : undefined
  const first = tickets ? at + 2 : at + 1
  const above = routes[first]
  return {
    tabsKey: tabs?.key,
    list: tickets ? 'tickets' : tabOf(tabs),
    ticketsKey: tickets?.key,
    stack,
    open: above && { key: above.key, name: above.name, params: { ...above.params } },
    depth: routes.length - first,
  }
}

/** The same stack with Tickets put in or taken out as the list. The open screens keep their keys, and so their state. */
export function withTickets({ stack, list }: Place, show: boolean): Nav | undefined {
  if (!stack || (list === 'tickets') === show) return
  const { routes } = stack
  const at = tabsAt(routes) + 1
  const next = [...routes.slice(0, at), ...(show ? [{ name: 'tickets' }] : []), ...routes.slice(show ? at : at + 1)]
  return { ...stack, routes: next, index: next.length - 1 }
}

/** Whether this list row is open on the right. */
export const isOpen = (open: Place['open'], name: string, params: Record<string, string> = {}): boolean =>
  open?.name === name && Object.entries(params).every(([k, v]) => open.params[k] === v)
