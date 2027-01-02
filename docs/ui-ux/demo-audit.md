# Demo regression checklist

[Audit #1023](https://github.com/inho-team/pitter/issues/1023) summarizes 19 phone screens and 26 desktop screens. Its tables group the findings differently. This checklist preserves all 52 detail rows. The scores out of five describe the original audit at v0.6.6, including its earlier v0.6.5 observations. A blank score means the audit did not rate that combination.

Run the static demo suite in `apps/web/e2e/demo.pw.ts` against the build under review. It opens every catalog entry with Korean text and the navy skin in light and dark mode at 390 × 844 and 1440 × 900. Set `PITTER_AUDIT_SHOTS=1` to keep frame captures in Playwright's output directory. The two catalog entries for the empty bot list and opening a chat also run even though the original table groups them with other screens.

A passing load check covers the viewport, language, theme where available, and isolation from external services. Use the checks below to review interactions and appearance. Record the commit and failing step before updating a score. Related issue numbers identify checks to repeat when their fixes land.

## Scenarios

| Screen | Phone | Desktop | Check |
| --- | --- | --- | --- |
| Registration | 3.0 |  | Check the disabled label and example phone name before typing. |
| Empty chat | 3.0 | 3.5 | Focus the composer from the empty screen. The action must leave the draft intact. |
| Direct chat | 2.5 | 3.0 | Check that one chat has a single title and that adding a tab still works. |
| Long reply | 2.5 | 3.0 | Scroll wide code. Turn wrapping on and off. Read the last column of the table. |
| Edit approval | 3.0 | 3.0 | Check filenames and line counts before approving. |
| Permanent deletion | 3.0 | 2.5 | Compare the destructive button with the regular approval. Verify the path. |
| Questions | 3.0 | 3.5 | Answer both steps. Check that the phone shows a compact summary. |
| Decline | 3.5 | 3.5 | Send an alternative and read the reply. |
| Delegated review | 3.5 | 3.5 | Expand the child review and inspect the result. |
| Background task | 3.5 | 3.5 | Stop the check and confirm it stays stopped. |
| Queue | 3.0 | 3.0 | Open actions by touch. Edit and remove separate messages. Check tablet controls with #1010. |
| Usage limit | 3.0 | 3.0 | Retry once and check that the limit clears. |
| Failed check | 2.5 | 2.5 | Expand the red failure label and find the cause and exit code. |
| Offline | 4.0 | 4.0 | Retry without contacting a live service. |
| Reconnecting | 3.0 | 3.0 | Retry and verify the chat returns without duplicate messages. |
| Permission denial |  | 3.5 | Read the blocked path and the next action. |
| Memory warning |  | 2.0 | Compare host values with the chat before and after stopping the task. See #1006. |
| Disk cleanup |  | 3.0 | Check the selected tab, pending removals and reclaimed space with #1010. |
| File changes | 2.5 | 2.5 | Compare the two guide diffs and open the review. See #1008. |

## Phone controls

| Screen | Phone | Desktop | Check |
| --- | --- | --- | --- |
| Bot list | 3.0 |  | Identify the usage for each engine and the connected device count. Check the team and row actions. |
| Chat menu | 2.5 |  | Check the right inset. Dismiss with Escape and a tap outside. Distinguish closing a session from closing a tab. |
| Ticket list | 3.5 |  | Read header actions and tags. Scroll the last ticket above the bottom bar. |
| Ticket sheet | 3.0 |  | Open PIT-40. Measure buttons, change the assignee and close without saving. |
| Spaces | 3.0 |  | Read the change count, distinguish hosts and reach the last row. |
| Settings index | 2.0 |  | Search in both languages. Return to the filtered list. |
| Usage by device | 1.5 |  | Open one device at a time. Check the login hint, heights and different samples. |
| General and notifications | 2.5 |  | Tap each label to change its switch. Check notification state after returning. |
| New tab and agent menus | 3.0 |  | Reorder entries and restore defaults. |
| Screen viewing and fonts | 2.5 |  | Read device status. Change and reset a font. |
| Shared preferences | 2.0 |  | Open all seven pages. Check nonempty groups and long values. |
| Locked devices | 2.5 |  | Check device names and status before unlocking. |
| PIN | 2.5 |  | Enter five digits, then six. Check the hint and submit state. |
| Unlocked devices | 1.5 |  | Expand one host and inspect actions, update feedback and warning text. |
| Phone access | 2.5 |  | Check QR expiry, device removal and restore interval. |

## Desktop controls

| Screen | Phone | Desktop | Check |
| --- | --- | --- | --- |
| Rail |  | 3.0 | Focus and hover each button. Check the active indicator. |
| Needs you |  | 2.5 | Compare the count, dates and row width. See #1004 for sample timestamps. |
| Channels and DMs |  | 3.0 | Compare the two composers and mentions. See #838, #802 and #1001. |
| Chat |  | 3.0 | Inspect the title, composer and message backgrounds. See #802. |
| Bot settings |  | 2.5 | Read long names, select skills and distinguish the selection limit from installed skills. |
| Connections |  | 2.5 | Read states without relying on dots. Check Drive instructions and file columns. |
| SSH terminal |  | 2.0 | Type in the connected terminal and check command echo with #999. |
| SSH and SFTP |  | 2.0 | Reconnect and cancel without duplicating tabs. See #998. |
| Database form |  | 2.0 | Pick a color and check dark mode contrast with #1000. |
| Transfer conflict |  | 2.5 | Upload under a new name. Check transfer direction and filenames with #1007. |
| Ticket details |  | 3.0 | Change tabs after creating a ticket. Check the saved ticket with #1005. |
| Work floor |  | 2.5 | Compare file order across updates. Read elapsed units and answer a request. |
| Activity |  | 3.0 | Open a pending item and compare its destination with #1002 and #1004. |
| Quick move and new tab |  | 3.0 | Scroll to the final option. Read why the browser is unavailable. |
| Studio |  | 2.5 | Switch projects from the project name. Check timeline ticks with #1003. |
| Settings navigation |  | 2.5 | Reach the last item above the footer at 1280 × 800 and 1440 × 900. Collapse and search groups. |
| Usage and cost |  | 2.5 | Compare the selected device, incomplete costs and account connection details. |
| General settings |  | 3.5 | Change themes and check section search and content width. |
