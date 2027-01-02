# Pitter design system

[Documentation](docs/README.md) · [Mobile design](docs/superpowers/specs/2026-12-23-pitter-mobile-app-design.md) · [UI copy](.agents/skills/ui-copy/SKILL.md)

<!-- design-md:section experience -->
## 1. Experience

<!-- design-md:claim scope kind=product-surface lang=en -->
### Scope

This system describes the native iOS and Android app in `apps/mobile`. People check a bot's work, reply, and control a connected computer. All clients share section 6's terminology and the skin names. Desktop navigation uses the brand colors. Native navigation uses the head colors.

The type roles and 12px minimum below apply to the native app. [Web and desktop typography](#web-and-desktop-typography) covers the Electron window, browsers, and the phone PWA.
<!-- design-md:claim-end -->

<!-- design-md:claim primary-tasks kind=user-outcomes count=4 lang=en -->
### Primary tasks

- Find agents waiting for a decision and reply in place.

- Assign work to a bot and continue the conversation.

- Use terminals, files, and changes in the selected worktree.

- Control a connected computer remotely.
<!-- design-md:claim-end -->

### Design direction

- The light theme head is the logo orange with navy text (default skin). The dark theme head is navy

- Separate layers with differences in brightness.

- Keep rows compact and easy to tap.

- Color is only for actions, status, and the head of tab screens

- The layout follows Slack mobile. A rounded body panel overlaps the head color, and lists sit on white (bg.canvas in the dark theme)

- Home shows, in order: horizontal cards, the waiting banner, channels, direct messages, worktrees

### Principles

- Make pending replies easy to find first.

- Apply the selected worktree to every pane.

- Place frequent actions near the bottom.

- Keep the last view and unsent text through a disconnection.

- Name the target and ask for confirmation before irreversible actions.

### Avoid

- Decorative uses of status colors

- Status conveyed by color alone

- Different colors for the same status. Working is `status.work`, done is `status.done`, a needed reply is `status.need` and waiting is `status.idle` on every screen

- Fading the accent for a button that cannot be pressed. Use `bg.control` with muted text

- Reordering a list when status changes

- Gesture-only actions

- Enabled controls for unavailable features

- Linear logos, artwork, or copy

<!-- design-md:section foundations -->
## 2. Foundations

<!-- design-md:claim foundations kind=rules-or-constraints lang=en -->
### Semantic tokens

For native dimensions, read px as pt on iOS and dp on Android.

- **color.dark.accent.fill**: `#f07454` — Primary button background
- **color.dark.accent.on**: `#111827` — Primary button label
- **color.dark.accent.text**: `#ffcfae` — Selected tab, link, cursor, and focus ring
- **color.dark.badge.done**: `#1e7446` — Done badge fill
- **color.dark.badge.fill**: `#c9382c` — Fill of the waiting count and the needs-answer badge
- **color.dark.badge.on**: `#ffffff` — Digits and symbols on a badge
- **color.dark.badge.work**: `#2d5bc9` — Working badge fill
- **color.dark.bg.canvas**: `#111827` — Screen background
- **color.dark.bg.card**: `#1c2639` — Cards and sheets
- **color.dark.bg.control**: `#29354b` — Buttons, selected rows, and pressed controls
- **color.dark.bg.deep**: `#0d1320` — Conversation and menu backgrounds on wide screens. Phones use bg.canvas
- **color.dark.bg.raised**: `#172033` — Header, bottom tabs, and input row
- **color.dark.brand.bar**: `#2a1a14` — Desktop top bar
- **color.dark.brand.ink**: `#f5e9e4` — Text in the desktop left list
- **color.dark.brand.muted**: `#d3b9ae` — Group names and secondary text in the desktop left list
- **color.dark.brand.on**: `#ffffff` — Text on the desktop top bar and selected rows
- **color.dark.brand.selected**: `#3a241c` — Pressed or selected row in the desktop left list
- **color.dark.brand.side**: `#1c1512` — Desktop left list background
- **color.dark.code.call**: `#8fb4ff` — Functions
- **color.dark.code.comment**: `#8d939d` — Comments
- **color.dark.code.keyword**: `#c9a2f2` — Keywords
- **color.dark.code.number**: `#e8c468` — Numbers and constants
- **color.dark.code.string**: `#7fd1a0` — Strings
- **color.dark.danger.fill**: `#c9382c` — Confirmation button for irreversible actions
- **color.dark.danger.on**: `#ffffff` — Destructive button label
- **color.dark.diff.add.bg**: `#10271a` — Added lines
- **color.dark.diff.del.bg**: `#331715` — Removed lines
- **color.dark.head.bar**: `#1f2a40` — Head of phone tab screens and the rail on wide screens
- **color.dark.head.field**: `#333d51` — Header search field and the icon background for selected or pressed rail tabs
- **color.dark.head.muted**: `#b9c1cf` — Search text in the head
- **color.dark.head.on**: `#fff8ef` — Header titles and icons, rail labels and icons
- **color.dark.line.control**: `#77839a` — Text field and outlined button borders
- **color.dark.line.subtle**: `#2a3549` — Decorative dividers
- **color.dark.status.done**: `#7fd1a0` — Complete, connected, or successful
- **color.dark.status.idle**: `#a3abba` — Waiting or checking
- **color.dark.status.need**: `#ff9a90` — Reply needed or error
- **color.dark.status.need-bg**: `#2c1614` — Background of a row awaiting a reply
- **color.dark.status.need-line**: `#5b3a38` — Border of the waiting banner
- **color.dark.status.need-soft**: `#2a2029` — Background of the waiting banner and called names
- **color.dark.status.work**: `#8fb4ff` — In progress
- **color.dark.text.body**: `#d8dbe2` — Body text
- **color.dark.text.muted**: `#a3abba` — Time, location, and help text
- **color.dark.text.strong**: `#fff8ef` — Titles and names
- **color.light.accent.fill**: `#f07454` — Primary button background
- **color.light.accent.on**: `#111827` — Primary button label
- **color.light.accent.text**: `#9c4a16` — Selected tab, link, cursor, and focus ring
- **color.light.badge.done**: `#1e7446` — Done badge fill
- **color.light.badge.fill**: `#b3261e` — Fill of the waiting count and the needs-answer badge
- **color.light.badge.on**: `#ffffff` — Digits and symbols on a badge
- **color.light.badge.work**: `#2d5bc9` — Working badge fill
- **color.light.bg.canvas**: `#ffffff` — Screen background
- **color.light.bg.card**: `#ffffff` — Cards and sheets
- **color.light.bg.control**: `#eef0f3` — Buttons, selected rows, and pressed controls
- **color.light.bg.deep**: `#ffffff` — Conversation and menu backgrounds on wide screens. Phones use bg.canvas
- **color.light.bg.raised**: `#ffffff` — Header, bottom tabs, and input row
- **color.light.brand.bar**: `#ffffff` — Desktop top bar
- **color.light.brand.ink**: `#20191a` — Text in the desktop left list
- **color.light.brand.muted**: `#6b4436` — Group names and secondary text in the desktop left list
- **color.light.brand.on**: `#111827` — Text on the desktop top bar and selected rows
- **color.light.brand.selected**: `#ffcebe` — Pressed or selected row in the desktop left list
- **color.light.brand.side**: `#fff1ec` — Desktop left list background
- **color.light.code.call**: `#2d5bc9` — Functions
- **color.light.code.comment**: `#5c626b` — Comments
- **color.light.code.keyword**: `#7442b8` — Keywords
- **color.light.code.number**: `#7a5200` — Numbers and constants
- **color.light.code.string**: `#1a6b40` — Strings
- **color.light.danger.fill**: `#b3261e` — Confirmation button for irreversible actions
- **color.light.danger.on**: `#ffffff` — Destructive button label
- **color.light.diff.add.bg**: `#e3f5ea` — Added lines
- **color.light.diff.del.bg**: `#fdeae8` — Removed lines
- **color.light.head.bar**: `#f07454` — Head of phone tab screens and the rail on wide screens
- **color.light.head.field**: `#f59e87` — Header search field and the icon background for selected or pressed rail tabs
- **color.light.head.muted**: `#3a2220` — Search text in the head
- **color.light.head.on**: `#111827` — Header titles and icons, rail labels and icons
- **color.light.line.control**: `#808691` — Text field and outlined button borders
- **color.light.line.subtle**: `#e2e5e9` — Decorative dividers
- **color.light.status.done**: `#1e7446` — Complete, connected, or successful
- **color.light.status.idle**: `#5c6372` — Waiting or checking
- **color.light.status.need**: `#b3261e` — Reply needed or error
- **color.light.status.need-bg**: `#fdeae8` — Background of a row awaiting a reply
- **color.light.status.need-line**: `#f6cdbf` — Border of the waiting banner
- **color.light.status.need-soft**: `#fff3ee` — Background of the waiting banner and called names
- **color.light.status.work**: `#2d5bc9` — In progress
- **color.light.text.body**: `#333b4a` — Body text
- **color.light.text.muted**: `#5c6372` — Time, location, and help text
- **color.light.text.strong**: `#111827` — Titles and names
- **elevation.floating**: `0 2px 6px rgba(0,0,0,0.15)` — Composer and jump to latest message button
- **elevation.popover**: `0 8px 24px rgba(0,0,0,0.32)` — Tablet windows and cards during a drag
- **elevation.sheet**: `0 -8px 32px rgba(0,0,0,0.40)` — Sheet over a 50% black scrim
- **haptic.error**: `notification-error` — Send failure or incorrect PIN
- **haptic.grab**: `impact-light` — Long press, card pickup, and sheet height change
- **haptic.select**: `selection` — Tabs, options, and Ctrl or Alt on the key row
- **haptic.success**: `notification-success` — Reply delivered, save, commit, or push complete
- **haptic.warning**: `notification-warning` — Confirm full access, deletion, or screen access
- **motion.change**: `200ms` — Expand rows or switch tabs
- **motion.enter**: `160ms` — Reveal the latest message button and reply time
- **motion.swap**: `150ms` — Switch between send and stop
- **motion.easing**: `[0.2,0,0,1]` — Enter and expand
- **motion.press**: `120ms` — Press and select
- **motion.reduced**: `100ms` — Fade with reduced motion
- **motion.sheet**: `280ms` — Sheet and screen transitions
- **radius.card**: `12px` — Cards
- **radius.control**: `8px` — Buttons and text fields
- **radius.floating**: `24px` — Radius of the floating conversation composer
- **radius.panel**: `18px` — Top corners of the body panel over the head and of the channel composer. px means pt on iOS and dp on Android
- **radius.pill**: `999px` — Status badges, rounded input fields, and avatars
- **radius.sheet**: `16px` — Top corners of a sheet
- **radius.tile**: `14px` — Horizontal cards, waiting banner, search field. px means pt on iOS and dp on Android
- **size.column**: `720px` — Maximum reading column width
- **size.sheet**: `480px` — Maximum sheet width
- **size.avatar**: `40px` — Bot avatar
- **size.edge**: `20px` — Reserved left edge for terminal and remote screen controls
- **size.fab**: `56px` — Floating button. px means pt on iOS and dp on Android
- **size.icon**: `24px` — Icon size
- **size.list**: `320px` — List width in a three-column layout
- **size.list.narrow**: `280px` — List width in a three-column layout below 800px wide
- **size.rail**: `76px` — Left rail width on wide screens. Add the left safe area separately
- **size.row.bot**: `84px` — Minimum bot row height. Grow with larger text
- **size.tabbar**: `56px` — Bottom tab height. Add the safe area separately
- **size.touch**: `48px` — Minimum touch target
- **space.1**: `4px` — Gap between an icon and text
- **space.2**: `8px` — Gap within a group
- **space.3**: `12px` — Vertical padding inside a row
- **space.4**: `16px` — Screen margins and gaps between groups
- **space.6**: `24px` — Gap between large groups
- **space.8**: `32px` — Empty state margins

### Skins

A skin sets the top bar and left navigation colors together with the accent color. The accent is not chosen separately. Mobile headers and the wide-screen rail share the same `head.*` tokens. In light mode, `head.bar` comes from the skin’s `brand.bar` with two exceptions. The orange skin uses the accent fill, and the white skin uses a gray control background to separate the header from the body. In dark mode, each skin uses a darker bar to reduce glare. The desktop sidebar uses `brand.*` directly. In the orange skin, the desktop bar and sidebar stay neutral in both themes, so that the accent marks only the main button, the selected row and the focus ring. The other skins use the same navigation colors in both themes. Body, settings, and conversation backgrounds and text follow the white or dark theme. Status symbols in the navigation area use the skin's text color when their contrast is too low.

| ID | Korean | English |
| --- | --- | --- |
| pitter | 주황 | Orange |
| navy | 남색 | Navy |
| purple | 보라색 | Purple |
| white | 흰색 | White |
| black | 검정색 | Black |
| blue | 파랑색 | Blue |

| Token | pitter | navy | purple | white | black | blue |
| --- | --- | --- | --- | --- | --- | --- |
| color.dark.accent.fill | `#f07454` | `#f07454` | `#b98ad6` | `#f07454` | `#f07454` | `#6fa0f2` |
| color.dark.accent.on | `#111827` | `#111827` | `#111827` | `#111827` | `#111827` | `#111827` |
| color.dark.accent.text | `#ffcfae` | `#ffcfae` | `#e4c8ee` | `#ffcfae` | `#ffcfae` | `#b9d3ff` |
| color.dark.brand.bar | `#2a1a14` | `#111827` | `#39164b` | `#ffffff` | `#000000` | `#1047ac` |
| color.dark.brand.side | `#1c1512` | `#1b2840` | `#4a205e` | `#ffffff` | `#101010` | `#1756ba` |
| color.dark.brand.selected | `#3a241c` | `#394f73` | `#744192` | `#e1e5ec` | `#3a3a3a` | `#326dd0` |
| color.dark.brand.on | `#ffffff` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.dark.brand.ink | `#f5e9e4` | `#f5f8ff` | `#fcf5ff` | `#171b24` | `#f5f5f5` | `#ffffff` |
| color.dark.brand.muted | `#d3b9ae` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |
| color.dark.head.bar | `#1f2a40` | `#1b2840` | `#321c40` | `#2a2f3a` | `#000000` | `#17305e` |
| color.dark.head.field | `#333d51` | `#303b51` | `#443051` | `#3d424c` | `#212121` | `#2c436c` |
| color.dark.head.on | `#fff8ef` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` |
| color.dark.head.muted | `#b9c1cf` | `#b9c1cf` | `#d6c3e0` | `#c2c5cc` | `#c2c2c2` | `#bccbe8` |

| Token | pitter | navy | purple | white | black | blue |
| --- | --- | --- | --- | --- | --- | --- |
| color.light.accent.fill | `#f07454` | `#f07454` | `#744192` | `#f07454` | `#f07454` | `#1756ba` |
| color.light.accent.on | `#111827` | `#111827` | `#ffffff` | `#111827` | `#111827` | `#ffffff` |
| color.light.accent.text | `#9c4a16` | `#9c4a16` | `#744192` | `#9c4a16` | `#9c4a16` | `#1756ba` |
| color.light.brand.bar | `#ffffff` | `#111827` | `#39164b` | `#ffffff` | `#000000` | `#1047ac` |
| color.light.brand.side | `#fff1ec` | `#1b2840` | `#4a205e` | `#ffffff` | `#101010` | `#1756ba` |
| color.light.brand.selected | `#ffcebe` | `#394f73` | `#744192` | `#e1e5ec` | `#3a3a3a` | `#326dd0` |
| color.light.brand.on | `#111827` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.light.brand.ink | `#20191a` | `#f5f8ff` | `#fcf5ff` | `#171b24` | `#f5f5f5` | `#ffffff` |
| color.light.brand.muted | `#6b4436` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |
| color.light.head.bar | `#f07454` | `#111827` | `#39164b` | `#eef0f3` | `#000000` | `#1047ac` |
| color.light.head.field | `#f59e87` | `#303643` | `#533462` | `#ffffff` | `#212121` | `#2f5fb7` |
| color.light.head.on | `#111827` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.light.head.muted | `#3a2220` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |

### Contrast pairs

- color.dark.text.strong on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.card: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.control: minimum 4.5:1
- color.dark.text.body on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.body on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.body on color.dark.bg.card: minimum 4.5:1
- color.dark.text.body on color.dark.bg.control: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.card: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.control: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.canvas: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.raised: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.card: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.control: minimum 4.5:1
- color.dark.status.need on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.need on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.need on color.dark.bg.card: minimum 4.5:1
- color.dark.status.need on color.dark.bg.control: minimum 4.5:1
- color.dark.status.work on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.work on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.work on color.dark.bg.card: minimum 4.5:1
- color.dark.status.work on color.dark.bg.control: minimum 4.5:1
- color.dark.status.done on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.done on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.done on color.dark.bg.card: minimum 4.5:1
- color.dark.status.done on color.dark.bg.control: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.card: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.control: minimum 4.5:1
- color.dark.status.need on color.dark.status.need-bg: minimum 4.5:1
- color.dark.text.strong on color.dark.status.need-bg: minimum 4.5:1
- color.dark.text.muted on color.dark.status.need-bg: minimum 4.5:1
- color.dark.accent.on on color.dark.accent.fill: minimum 4.5:1
- color.dark.danger.on on color.dark.danger.fill: minimum 4.5:1
- color.dark.brand.on on color.dark.brand.bar: minimum 4.5:1
- color.dark.brand.on on color.dark.brand.selected: minimum 4.5:1
- color.dark.brand.ink on color.dark.brand.side: minimum 4.5:1
- color.dark.brand.muted on color.dark.brand.side: minimum 4.5:1
- color.dark.code.keyword on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.keyword on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.keyword on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.string on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.string on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.string on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.number on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.number on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.number on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.call on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.call on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.call on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.comment on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.comment on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.comment on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.text.body on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.text.body on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.text.muted on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.text.muted on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.line.control on color.dark.bg.canvas: minimum 3:1
- color.dark.line.control on color.dark.bg.raised: minimum 3:1
- color.dark.line.control on color.dark.bg.card: minimum 3:1
- color.light.text.strong on color.light.bg.canvas: minimum 4.5:1
- color.light.text.strong on color.light.bg.raised: minimum 4.5:1
- color.light.text.strong on color.light.bg.card: minimum 4.5:1
- color.light.text.strong on color.light.bg.control: minimum 4.5:1
- color.light.text.body on color.light.bg.canvas: minimum 4.5:1
- color.light.text.body on color.light.bg.raised: minimum 4.5:1
- color.light.text.body on color.light.bg.card: minimum 4.5:1
- color.light.text.body on color.light.bg.control: minimum 4.5:1
- color.light.text.muted on color.light.bg.canvas: minimum 4.5:1
- color.light.text.muted on color.light.bg.raised: minimum 4.5:1
- color.light.text.muted on color.light.bg.card: minimum 4.5:1
- color.light.text.muted on color.light.bg.control: minimum 4.5:1
- color.light.accent.text on color.light.bg.canvas: minimum 4.5:1
- color.light.accent.text on color.light.bg.raised: minimum 4.5:1
- color.light.accent.text on color.light.bg.card: minimum 4.5:1
- color.light.accent.text on color.light.bg.control: minimum 4.5:1
- color.light.status.need on color.light.bg.canvas: minimum 4.5:1
- color.light.status.need on color.light.bg.raised: minimum 4.5:1
- color.light.status.need on color.light.bg.card: minimum 4.5:1
- color.light.status.need on color.light.bg.control: minimum 4.5:1
- color.light.status.work on color.light.bg.canvas: minimum 4.5:1
- color.light.status.work on color.light.bg.raised: minimum 4.5:1
- color.light.status.work on color.light.bg.card: minimum 4.5:1
- color.light.status.work on color.light.bg.control: minimum 4.5:1
- color.light.status.done on color.light.bg.canvas: minimum 4.5:1
- color.light.status.done on color.light.bg.raised: minimum 4.5:1
- color.light.status.done on color.light.bg.card: minimum 4.5:1
- color.light.status.done on color.light.bg.control: minimum 4.5:1
- color.light.status.idle on color.light.bg.canvas: minimum 4.5:1
- color.light.status.idle on color.light.bg.raised: minimum 4.5:1
- color.light.status.idle on color.light.bg.card: minimum 4.5:1
- color.light.status.idle on color.light.bg.control: minimum 4.5:1
- color.light.status.need on color.light.status.need-bg: minimum 4.5:1
- color.light.text.strong on color.light.status.need-bg: minimum 4.5:1
- color.light.text.muted on color.light.status.need-bg: minimum 4.5:1
- color.light.accent.on on color.light.accent.fill: minimum 4.5:1
- color.light.danger.on on color.light.danger.fill: minimum 4.5:1
- color.light.brand.on on color.light.brand.bar: minimum 4.5:1
- color.light.brand.on on color.light.brand.selected: minimum 4.5:1
- color.light.brand.ink on color.light.brand.side: minimum 4.5:1
- color.light.brand.muted on color.light.brand.side: minimum 4.5:1
- color.light.code.keyword on color.light.bg.canvas: minimum 4.5:1
- color.light.code.keyword on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.keyword on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.string on color.light.bg.canvas: minimum 4.5:1
- color.light.code.string on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.string on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.number on color.light.bg.canvas: minimum 4.5:1
- color.light.code.number on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.number on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.call on color.light.bg.canvas: minimum 4.5:1
- color.light.code.call on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.call on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.comment on color.light.bg.canvas: minimum 4.5:1
- color.light.code.comment on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.comment on color.light.diff.del.bg: minimum 4.5:1
- color.light.text.body on color.light.diff.add.bg: minimum 4.5:1
- color.light.text.body on color.light.diff.del.bg: minimum 4.5:1
- color.light.text.muted on color.light.diff.add.bg: minimum 4.5:1
- color.light.text.muted on color.light.diff.del.bg: minimum 4.5:1
- color.light.line.control on color.light.bg.canvas: minimum 3:1
- color.light.line.control on color.light.bg.raised: minimum 3:1
- color.light.line.control on color.light.bg.card: minimum 3:1
- color.dark.head.on on color.dark.head.bar: minimum 4.5:1
- color.dark.head.on on color.dark.head.field: minimum 4.5:1
- color.dark.head.muted on color.dark.head.field: minimum 4.5:1
- color.dark.text.strong on color.dark.status.need-soft: minimum 4.5:1
- color.dark.text.muted on color.dark.status.need-soft: minimum 4.5:1
- color.dark.accent.text on color.dark.status.need-soft: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.fill: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.work: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.done: minimum 4.5:1
- color.dark.badge.fill on color.dark.bg.canvas: minimum 3:1
- color.light.head.on on color.light.head.bar: minimum 4.5:1
- color.light.head.on on color.light.head.field: minimum 4.5:1
- color.light.head.muted on color.light.head.field: minimum 4.5:1
- color.light.text.strong on color.light.status.need-soft: minimum 4.5:1
- color.light.text.muted on color.light.status.need-soft: minimum 4.5:1
- color.light.accent.text on color.light.status.need-soft: minimum 4.5:1
- color.light.badge.on on color.light.badge.fill: minimum 4.5:1
- color.light.badge.on on color.light.badge.work: minimum 4.5:1
- color.light.badge.on on color.light.badge.done: minimum 4.5:1
- color.light.badge.fill on color.light.bg.canvas: minimum 3:1

### Reduced motion

Required.

### Foundation rules

- Use the accent color only for the single most important button on a screen, links, the cursor, and focus. In Activity, use it for one allow button per item. Mark the selected tab with a filled icon and bold text.

- Skins change only the tokens in the Skins table. Status colors stay fixed. Apply every contrast threshold in both themes of every skin.

- Coral `#f07454` resembles the reply-needed red. Reserve it for accent.fill. Use accent.text for text, lines, and dots.

- Pair each status shape with text, including in skins with blue or purple accents.

- Separate layers by background brightness rather than shadow. Use shadows only for sheets, floating windows, and floating buttons.

- Dividers are decorative. Use line.control where a boundary identifies a field or control.

- With reduced motion, replace movement and expansion with the motion.reduced fade and stop rotating indicators.

- Use haptics only with visible results. Keep streaming output silent.
<!-- design-md:claim-end -->

<!-- design-md:section typography-assets -->
## 3. Typography and assets

### Type roles

The following roles, assets, and rules describe the native app.

| Role | Usage | Family | Size | Weight | Line height |
|---|---|---|---|---|---|
| screen-title | Screen title. iOS Title 2, Android headlineSmall | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 22px | 600 | 1.27 |
| section | Team and group headings. iOS Subheadline, Android titleSmall | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 14px | 600 | 1.43 |
| row-title | Bot and list names. iOS Body, Android titleMedium | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 16px | 600 | 1.375 |
| body | Messages and body text. iOS Body, Android bodyLarge | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 16px | 400 | 1.5 |
| support | Last message and description. iOS Subheadline, Android bodyMedium | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 14px | 400 | 1.43 |
| caption | Time, status, and tab names. Smallest role. iOS Caption 1, Android labelMedium | SF Pro and Apple SD Gothic Neo on iOS. Roboto and the device Korean font on Android | 12px | 500 | 1.33 |
| code | Code and diffs | JetBrains Mono with system fallback for Korean | 13px | 400 | 1.54 |
| terminal | Terminal. Choose 12, 13, or 14px | JetBrains Mono with system fallback for Korean | 13px | 400 | 1.38 |
| head-title | Tab screen title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 22px | 800 | 1.27 |
| group | Home group names and the waiting banner title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 15px | 700 | 1.33 |
| list | Names in the Home list | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 17px | 400 | 1.41 |
| list-strong | Names of Home rows that need an answer | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 17px | 700 | 1.41 |
| name | Speaker in a conversation and the conversation title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 16px | 700 | 1.375 |
| preview | Last message in the DM list | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 15px | 400 | 1.4 |
| meta | Time and secondary text in a conversation | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 13px | 400 | 1.38 |
| badge | Waiting count and activity kind | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 13px | 700 | 1.38 |
| location | Computer and worktree names | JetBrains Mono with system fallback for Korean | 12px | 400 | 1.33 |

### Assets

| Asset | Kind | Source status | License status | Source | Notes |
|---|---|---|---|---|---|
| system-ui-fonts | font | official | not-required | iOS and Android system fonts | Request by system name without bundling font files |
| jetbrains-mono | font | licensed-sourced | verified | @fontsource/jetbrains-mono | The [native terminal](apps/mobile/scripts/build-terminal.mts) embeds Latin 400 and 500 under SIL Open Font License 1.1. |

### Rules

- Interface text uses the system font. Hangul uses weights 400, 500, and 600. Use 700 only for group names, speakers, rows that need an answer, and the selected tab, and 800 only for tab screen titles.

- Follow system text scaling. Allow extra lines instead of clipping at a fixed height.

- At 200% text size, move bot status and time below the name.

- Keep tab labels on one line. At larger sizes, show an enlarged label on long press.

- Provide independent text size controls for code and terminal views.

- Use at least 12px for text.

- Use sentence case for English labels.

### Web and desktop typography

[Web font imports](apps/web/src/theme/fonts.ts) supply these weights. The mockup simulated bold. The app includes real 700 faces so browsers can render bold without synthesizing strokes.

| Asset | Fontsource package | Bundled weights |
| --- | --- | --- |
| Inter | `@fontsource/inter` | 400, 500, 600, 700 |
| Noto Sans KR | `@fontsource/noto-sans-kr` | 400, 500, 600, 700 |
| JetBrains Mono | `@fontsource/jetbrains-mono` | 400, 500, 700 |

No Hangul font here has an italic, so Markdown emphasis that holds Hangul stays upright at its own weight over a dotted underline. The text decides this, not the page language. Other emphasis is italic.

Unless the user overrides the family, the interface tries Inter, Apple SD Gothic Neo, Noto Sans KR, then system and generic sans-serif fonts. Use the following exceptions when reviewing existing web CSS and inline styles. Keep new body text at least 12px. Check labels and controls at 200% zoom before extending an exception.

| Size | Existing web use | Examples |
| --- | --- | --- |
| 9px and 9.5px | Counts over icons | [Extension badge](apps/web/src/browser/extensions/extensions.css), [phone change count](apps/web/src/mobile/SpacesScreen.tsx) |
| 10px and 10.5px | Compact indicators, symbols, and short status labels | [Pane header](apps/web/src/terminal/pane-header.css), [status bar](apps/web/src/chrome/StatusBar.tsx), [workflow palette](apps/web/src/workflow/Palette.tsx) |
| 11px and 11.5px | Secondary text, dense lists, review controls, and notes | [Change rows](apps/web/src/git/change-row.css), [agent panel](apps/web/src/chrome/AgentsPanel.tsx), [review bar](apps/web/src/git/ReviewBar.tsx), [notes](apps/web/src/git/NoteCard.tsx) |

<!-- design-md:section components-states -->
## 4. Components and states

### Component: bot-row

**Semantics:** Show a bot's name, status, latest message, and location. Open its conversation.

- Anatomy: Avatar and engine, name and lead star, status, time, latest message, computer and worktree, expanded question and reply buttons
- Variants: Default, expanded for reply, waiting, disconnected
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, selected
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.status.need, color.light.status.need, color.dark.status.need-bg, color.light.status.need-bg, color.dark.status.work, color.light.status.work, color.dark.status.done, color.light.status.done, color.dark.status.idle, color.light.status.idle, size.row.bot, size.avatar

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: channel-row

**Semantics:** Select a channel, bot, or worktree on Home.

- Anatomy: leading mark (icon or face with status), name with role, last message or question, waiting count
- Variants: Channel, direct message, worktree
- States: default, hover, focus-visible, pressed, selected
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, color.dark.badge.on, color.light.badge.on, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | Omit rows that cannot open. |
| loading | not-applicable | Load the entire list. |
| error | not-applicable | Show errors in the connection banner. |
| success | not-applicable | Navigation needs no success indicator. |

### Component: activity-row

**Semantics:** Shows what needs an answer and where it came from, and takes the answer in place

- Anatomy: kind icon and name (question, command approval, waiting), computer and worktree, time, red dot, face, name, question or command, answer buttons
- Variants: question, command approval, workflow choice in a channel, answered in the terminal
- States: default, hover, focus-visible, pressed, disabled, loading, error
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, color.dark.accent.fill, color.light.accent.fill, color.dark.line.subtle, color.light.line.subtle, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | The row disappears once the answer is delivered |

### Component: face-badge

**Semantics:** Shows the status of a bot on its avatar

- Anatomy: circle at the bottom right of the face, a different symbol per status, ring in the background color
- Variants: needs answer (exclamation mark), working (open ring), done (check), idle (empty circle), checking (question mark)
- States: default
- Token references: color.dark.badge.fill, color.light.badge.fill, color.dark.badge.work, color.light.badge.work, color.dark.badge.done, color.light.badge.done, color.dark.badge.on, color.light.badge.on, color.dark.text.muted, color.light.text.muted

- Interaction kind: static

### Component: message-row

**Semantics:** Read a channel message and the work it started.

- Anatomy: date divider, face, name, time, body, assigned bot and progress, workflow choice, link to the conversation, repliers' faces with the count and last time
- Variants: Own message, bot message, thread starter
- States: default, hover, focus-visible, pressed
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.accent.text, color.light.accent.text, color.dark.status.need, color.light.status.need, color.dark.status.work, color.light.status.work, size.avatar, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | Only controls inside the row respond to taps. |
| loading | not-applicable | The status label shows progress. |
| error | applicable |  |
| success | not-applicable | Replies show completed work. |

### Component: status-label

**Semantics:** Identify status by shape and text.

- Anatomy: Shape and text
- Variants: Filled circle with exclamation mark for reply needed, rotating ring for active work, check for complete, hollow circle for waiting, question mark for checking
- States: default
- Token references: color.dark.status.need, color.light.status.need, color.dark.status.work, color.light.status.work, color.dark.status.done, color.light.status.done, color.dark.status.idle, color.light.status.idle

- Interaction kind: non-interactive
- Interaction reason: The containing row handles taps. The status label has no independent action.

### Component: primary-button

**Semantics:** Perform the primary action.

- Anatomy: Label and progress indicator
- Variants: Default, destructive
- States: default, hover, focus-visible, disabled, loading, error, success, pressed
- Token references: color.dark.accent.fill, color.light.accent.fill, color.dark.accent.on, color.light.accent.on, color.dark.accent.text, color.light.accent.text, size.touch, radius.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: secondary-button

**Semantics:** Offer secondary actions.

- Anatomy: Label and icon
- States: default, hover, focus-visible, disabled, loading, error, success, pressed
- Token references: color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.line.control, color.light.line.control, size.touch, radius.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: answer-actions

**Semantics:** Answer a question or an approval request.

- Anatomy: Choice buttons, free text, and delivery result
- Variants: Up to three options inline or all options stacked in a sheet
- Sending: On the full card and sheet, choosing an option only selects it. A separate button sends the answer. Only the compact row, whose choices look like buttons, answers on press
- Finished: A question that is already closed shows its result when known and one button to the chat. It never offers a different pending question in its place
- Context: The full card shows the reason it was given. Below the answer buttons come the last words, the steps taken and a button to the changes
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, answered on another device, delivery unknown
- Token references: color.dark.accent.fill, color.light.accent.fill, color.dark.accent.on, color.light.accent.on, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, size.touch, space.2

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: composer

**Semantics:** Compose a message and choose attachments, permissions, and a model.

- Anatomy: field, attachment, permission, model, voice, send or stop. Channels and DMs: resize handle, field, @ and / buttons, receiving bot, send
- Variants: session conversation (radius.floating, size.column), rounded panel for channels and DMs
- States: default, hover, focus-visible, disabled, loading, error, listening, offline
- Token references: radius.floating, size.column, color.dark.bg.card, color.light.bg.card, color.dark.line.control, color.light.line.control, color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.accent.fill, color.light.accent.fill, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | The sent message appears in chat. |

### Component: tab-bar

**Semantics:** Switch between screens at the same level.

- Anatomy: icon (filled when selected), name, red dot when an answer is needed (a count on the rail)
- Variants: Four bottom tabs on phones (Home, DM, Activity, More), five work tabs, left rail on wide screens (Home, DM, Activity, Tickets and More, with Search and Settings at the bottom)
- States: default, hover, focus-visible, pressed, selected
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, size.tabbar, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | Open unavailable tabs and explain why the feature is unavailable. |
| loading | not-applicable | The destination screen handles loading. |
| error | not-applicable | Show errors on the destination screen. |
| success | not-applicable | Navigation needs no success indicator. |

### Component: sheet

**Semantics:** Complete a short task over the current screen.

- Anatomy: Handle, title, close button, content, and bottom actions
- Variants: Content height, half height, nearly full height
- States: default, focus-visible, loading, error
- Token references: color.dark.bg.card, color.light.bg.card, color.dark.text.strong, color.light.text.strong, radius.sheet, elevation.sheet, motion.sheet

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | The sheet has no hover state. |
| focus-visible | applicable |  |
| disabled | not-applicable | Disable the trigger if the sheet cannot open. |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | Close on success. |

### Component: file-row

**Semantics:** Open a folder or a file in the appropriate viewer.

- Anatomy: Type icon, name, change indicator, size, and action menu
- Variants: Folder, text file, binary file
- States: default, hover, focus-visible, disabled, loading, error, pressed, selected
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.status.done, color.light.status.done, size.touch, size.icon

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | The list and conversation show the result. |

### Component: code-view

**Semantics:** Read code and select lines to copy or send to chat.

- Anatomy: Line numbers, code, selection, and bottom toolbar
- Variants: View, edit, diff
- States: default, focus-visible, loading, error, success, selected, partially loaded
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.code.keyword, color.light.code.keyword, color.dark.code.string, color.light.code.string, color.dark.code.number, color.light.code.number, color.dark.code.call, color.light.code.call, color.dark.code.comment, color.light.code.comment, color.dark.text.muted, color.light.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | Select lines by touch or focus. |
| focus-visible | applicable |  |
| disabled | not-applicable | Keep reading available and disable only editing. |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: key-row

**Semantics:** Send keys missing from the phone keyboard.

- Anatomy: Keys and tools button
- Variants: Terminal, remote screen
- States: default, hover, focus-visible, disabled, pressed, latched once, locked
- Token references: color.dark.bg.raised, color.light.bg.raised, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | not-applicable | Send each key immediately. |
| error | not-applicable | Show connection errors once at the top of the screen. |
| success | not-applicable | The terminal or remote screen shows the result. |

### Component: screen-control

**Semantics:** View the computer screen and send pointer and keyboard input.

- Anatomy: Video, pointer, exit button, and toolbar
- Variants: Pointer, direct touch, view only
- States: default, hover, focus-visible, disabled, loading, error, reconnecting
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.bg.raised, color.light.bg.raised, color.dark.text.strong, color.light.text.strong, size.edge, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | Show the screen once connected. |

### Component: computer-row

**Semantics:** Check a computer's connection and work, then open it.

- Anatomy: Device icon, name, connection, latency, active work, and screen button
- States: default, hover, focus-visible, disabled, loading, error, pressed, disconnected
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.status.done, color.light.status.done, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | Connected is the default state. |

### Component: pin-pad

**Semantics:** Enter the admin PIN.

- Anatomy: Digit slots, number buttons, delete, next, and remaining attempts
- Variants: Unlock, current PIN, new PIN, repeat new PIN
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, locked
- Token references: color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: connection-banner

**Semantics:** Show a disconnection and the last contact time.

- Anatomy: Icon, text, and retry button
- Variants: Brief interruption, one computer disconnected
- States: default, hover, focus-visible, loading, error, success
- Token references: color.dark.bg.card, color.light.bg.card, color.dark.text.strong, color.light.text.strong, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | Retry stays available. |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Rules

- Use touch targets of at least 48px with at least 8px between them.

- On press, use bg.control or reduce opacity to 70%. Keep tab icons at full size. Scale tappable cards and floating buttons to 97% unless reduced motion is on.

- Explain disabled actions beside the button.

- Block duplicate taps while sending and keep the button width stable.

- Never retry an action automatically if its result is unknown.

- Show hover states only on tablets with a keyboard or pointer.

<!-- design-md:section layout-platforms -->
## 5. Layout and platforms

### Responsive constraints

- Minimum supported width: 320px
- Reflow target: 200% zoom

### Layout rules

- On the web, show channel name, teams, bots, lead, and work location in a right panel beside the conversation. Use a right drawer in narrow windows. Open short team, bot, and ticket edits in dialogs. Manage the default space and workflow in team settings.

- On the web, open tickets from the left rail, next to channels and bots. The list takes the left panel, or the left drawer in narrow windows. The Kanban board opens as a tab.

- On the web, the right panel holds the tools for a selected workspace in advanced mode: files, Git, checks, and past sessions. With no workspace selected, and in basic mode, leave out the panel and its button.

- If the shorter side is under 600 or width is under 700, use bottom tabs and a single screen, including on landscape phones.

- A tab screen has the title, my face (Settings), the search field, and the filter button in the head, with the body panel overlapping below. The button for new work floats at the bottom right in `accent.fill`.

- Home starts with one line of counts (working, to do, today, waiting). Each count opens its list, and a count of zero is left out. Do not put dashboard tiles above the list.

- In the list column of an unfolded phone, the name and the last message get their own lines and wrap to two lines.

- The phone app and the phone web page share skin colors, bot icons, and the rounded square avatar. Their menus differ on purpose: the app opens conversations first (Home, DMs, Activity, More), and the web page carries the desktop panels (bots, tickets, spaces).

- On the phone, a setting that is on or off is a switch, one choice from a list is a row with a check at the end, and only picking several uses a square. iOS text fields are filled without a line. A screen has one filled button; the other actions are text buttons. A setting has at most one short line of help.

- Before an action that cannot be undone, ask with a red button on both systems. Android dialogs have one button color, so Android asks in a sheet (`useAskDanger`).

- With a shorter side of at least 600 and width of at least 700, use 20px margins, a maximum content width of 720px, and a maximum sheet width of 480px. Place the rail, list, and work view side by side, as on the desktop, in both orientations of an unfolded phone. The list is 280px wide below 800px and 320px from there, which leaves the work view as wide as a phone.

- The rail shows Home, DM, Activity, Tickets, and More in that order, with Search and Settings at the bottom. Choosing a list on the rail changes only the list column, and the open screen stays. Tickets uses the list column and opens a ticket in the work view. Phones keep four bottom tabs and reach Tickets and Settings from More. Define every menu item once, in `apps/mobile/src/state/menu.ts`.

- More lists every screen that the tabs or the rail do not show, without a collapsed group. Settings comes last on a phone. Requests that need an answer stay in Activity.

- Folding and unfolding keeps the open screen and unsent text.

- The rail stays visible when a screen opens and shares its icons and labels with the bottom tabs. Choosing a skin in Settings immediately updates the rail background (`head.bar`), selected and pressed icon backgrounds (`head.field`), and icons and labels (`head.on`). In the light Pitter skin, `head.on` has 6.19:1 contrast against the rail and 8.55:1 against the selected icon background.

- With a shorter side of at least 600 and width of at least 1160, add a secondary pane.

- Keep the primary action in the bottom 40% of the screen.

- Hide bottom tabs when the keyboard opens and place the composer above it.

- Provide a button for every gesture.

- Limit horizontal scrolling to long code and diff lines. Keep the page fixed horizontally.

### Platform: ios

- Swipe from the left edge to go back.
- Use system sheet detents.
- Support accessibility sizes in Dynamic Type.
- Add the home indicator safe area below the tabs.

### Platform: android

- Handle system back in order, closing the sheet, keyboard, then screen.
- Support text scaling up to 200%.
- Show ripple feedback on press.
- Draw edge to edge and add system bar insets separately.

<!-- design-md:section content-locales -->
## 6. Content and locales

### Voice

- Use short, clear sentences. Use the polite conversational style in Korean.

- Explain the result and the next action.

- Avoid blaming the user.

### Terminology

| Term | Korean | Usage |
| --- | --- | --- |
| Workflow | 워크플로 | Use 워크플로 승인 요청 for pending workflow approvals. |
| Workspace | 작업 공간 | Preserve external product names such as Linear 워크스페이스. |
| Mail inbox | 받은편지함 | Reserve this label for mail. |
| Bot | 봇 | A member the user configures. Use **Bots** for the English list title. |
| Done | 끝남 | The agent finished replying. |
| Reply needed | 답 필요 | A question or approval awaits a decision. |
| Waiting | 대기 | Work has yet to start. |
| Agent | 에이전트 | The running engine and session, such as Claude Code or Codex. |
| In progress | 진행 중 | Work is active. |
| Channel | 채널 | A conversation with one or more bots. Prefix its name with `#`. |
| Direct message | 다이렉트 메시지 | Use DM for a private conversation with one bot. |
| Activity | 활동 | Questions and approvals waiting for a reply. |
| Computer | 컴퓨터 | A device connected to Pitter. |
| Background app | 백그라운드 앱 | The Pitter daemon on a computer. Avoid daemon and 데몬 on screen. |
| Delegated work | 맡긴 작업 | Work a bot assigns to another agent. Avoid worker and 워커 in chat. |
| Work location | 작업 위치 | Where a channel, team, or ticket works. Reserve worktree for Git management screens. |

### Locale: ko (supported)

- Aim for about four syllables in Korean status labels.
- Match particles to the final sound of each name.
- Keep relative times short, such as 지금, 8분, and 어제.

### Locale: en (supported)

- Use sentence case.
- Allow labels to expand by 30% without clipping buttons.

<!-- design-md:section governance -->
## 7. Governance

<!-- design-md:claim authority kind=project-system lang=en -->
### Authority

This document defines the design rules for the scope above.
<!-- design-md:claim-end -->

<!-- design-md:claim application-priority order=prompt-fact,repository-fact,system-contract,reference-inspiration lang=en -->
### Application priority

1. Explicit user instructions for the request.
2. Repository facts.
3. This design system.
4. Reference material.
<!-- design-md:claim-end -->

<!-- design-md:claim unknowns policy=absent-at-smallest-unresolved-boundary lang=en -->
### Unknowns

Omit only the smallest unresolved value or group. Leave it unspecified until evidence is available.
<!-- design-md:claim-end -->

<!-- design-md:claim changes policy=review-record-validate-before-adoption lang=en -->
### Changes

Record, review, and validate each change before adoption.
<!-- design-md:claim-end -->

### Additional change rules

- Recalculate contrast after changing colors.

- Match desktop colors for states with the same meaning.

### Decision provenance

- typography_assets.terminal_hangul_mono_family — unresolved; evidence: the repository contains no D2Coding font file
- typography_assets.engine_mark_app_usage — unresolved; evidence: apps/web/NOTICE.md
