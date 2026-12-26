import { fireEvent, screen, within } from '@testing-library/react'

type Name = string | RegExp
const starts = (label: Name) => (typeof label === 'string' ? new RegExp(` ${label}$|^${label}`) : label)

/** The button of a select. Its name is the current value followed by the label. */
export const picker = (label: Name, scope = document.body) => within(scope).getByRole('button', { name: starts(label) })

/** Opens a select and picks an option. */
export function pick(label: Name, option: Name, scope?: HTMLElement) {
  fireEvent.click(picker(label, scope))
  // React Aria also renders hidden native options for each select on the page.
  const list = screen.getByRole('listbox')
  fireEvent.click(within(list).getByRole('option', { name: option }))
}

/** Text shown in a date or time field. */
export const shownIn = (label: string) =>
  screen
    .getAllByRole('group', { name: label })
    .map((x) => x.textContent!.replace(/[\u2066-\u2069]/g, ''))
    .join('')

/** Types digits into one segment (year, month, day, hour, minute) of a date or time field. */
export function typeDigits(label: string, part: RegExp, digits: string) {
  const [group] = screen.getAllByRole('group', { name: label })
  const seg = within(group!).getByRole('spinbutton', { name: part })
  fireEvent.focus(seg)
  for (const data of digits)
    fireEvent(seg, new InputEvent('beforeinput', { data, inputType: 'insertText', bubbles: true, cancelable: true }))
}
