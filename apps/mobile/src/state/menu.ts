import type { TextKey } from '../i18n'
import type { IconName } from '../ui/icons'

interface Item {
  name: string
  icon: IconName
  title: TextKey
  help?: TextKey
  /** Where the phone shows it. Left out if the phone reaches it another way. */
  phone?: 'tab' | 'more' | 'advanced'
  /** Where a wide screen shows it. `list` opens in the list column and `foot` sits at the bottom of the rail. */
  wide: 'list' | 'foot' | 'more' | 'advanced'
}

/** Every place in the app menu, in order. `name` is the screen's route. Both layouts pick their items from here. */
const MENU = [
  { name: 'index', icon: 'home', title: 'tab.home', phone: 'tab', wide: 'list' },
  { name: 'dms', icon: 'dm', title: 'tab.dms', phone: 'tab', wide: 'list' },
  { name: 'activity', icon: 'bell', title: 'tab.activity', phone: 'tab', wide: 'list' },
  { name: 'computers', icon: 'computer', title: 'tab.computers', help: 'more.computers', phone: 'more', wide: 'more' },
  { name: 'browsers', icon: 'browser', title: 'browser.title', help: 'more.browser', phone: 'more', wide: 'more' },
  { name: 'studio', icon: 'play', title: 'studio.title', help: 'more.studio', phone: 'more', wide: 'more' },
  { name: 'tickets', icon: 'ticket', title: 'tab.tickets', help: 'more.tickets', phone: 'more', wide: 'list' },
  { name: 'workflows', icon: 'flow', title: 'flow.title', help: 'more.workflows', phone: 'more', wide: 'more' },
  { name: 'schedule', icon: 'calendar', title: 'cal.title', help: 'more.schedule', phone: 'more', wide: 'more' },
  { name: 'knowledge', icon: 'book', title: 'knowledge.title', help: 'more.knowledge', phone: 'more', wide: 'more' },
  { name: 'more', icon: 'more', title: 'tab.more', phone: 'tab', wide: 'list' },
  { name: 'jump', icon: 'search', title: 'tab.search', wide: 'foot' },
  { name: 'settings', icon: 'settings', title: 'common.settings', help: 'more.settings', phone: 'more', wide: 'foot' },
  { name: 'floor', icon: 'bots', title: 'floor.title', help: 'floor.help', phone: 'advanced', wide: 'advanced' },
  { name: 'spaces', icon: 'branch', title: 'tab.spaces', help: 'more.spaces', phone: 'advanced', wide: 'advanced' },
  {
    name: 'remote-projects',
    icon: 'computer',
    title: 'remote.projects',
    help: 'remote.help',
    phone: 'advanced',
    wide: 'advanced',
  },
  {
    name: 'connections',
    icon: 'server',
    title: 'ssh.title',
    help: 'more.connections',
    phone: 'advanced',
    wide: 'advanced',
  },
] as const satisfies readonly Item[]

type Entry = (typeof MENU)[number]
type Described = Extract<Entry, { help: TextKey }>

export const TABS = MENU.filter((x) => 'phone' in x && x.phone === 'tab') as Extract<Entry, { phone: 'tab' }>[]
export const LISTS = MENU.filter((x) => x.wide === 'list') as Extract<Entry, { wide: 'list' }>[]
export const FOOT = MENU.filter((x) => x.wide === 'foot') as Extract<Entry, { wide: 'foot' }>[]

/** What the More list shows on a phone or a wide screen. */
export const moreItems = (on: 'phone' | 'wide', group: 'more' | 'advanced'): Described[] =>
  MENU.filter((x): x is Described => 'help' in x && x[on] === group)

export type Tab = (typeof TABS)[number]['name']
/** A list the wide screen can show in its list column. */
export type List = (typeof LISTS)[number]['name']
