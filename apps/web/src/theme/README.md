# Web and desktop controls

Use the Slack pattern of a quiet surface, a distinct field outline, compact grouped actions and one visibly emphasized next step. Navigation keeps its own skin colors. The table below extends the web typography in DESIGN.md.

| Element | Use | States |
| --- | --- | --- |
| Field | TextInput, TextArea, NumberInput or Field around a native control with ui-input | Muted placeholder, stronger hover border, accent border and halo on focus, red invalid border, dimmed disabled |
| Choice | Select for searchable or rich options, ui-input on a native select for simple forms | Show focus while expanded, highlight the current keyboard option and check the selected value |
| Action | ActionButton for secondary actions, primary for the next step, danger for a destructive action, ui-close for an icon-only close button | Hover, pressed, visible keyboard focus and native disabled. Always pair accent-fill with accent-on |
| Dialog | DialogFrame with a title, optional tabs, scrolling body, alert and wrapping footer. Native dialog and custom layouts use ui-dialog | Keep the title and close action visible, dismiss the top layer first, retain native form submission and keyboard navigation |

Use 36px controls on an 8px radius. Use small for 32px rows and touch for phone sheets. Coarse pointers get at least 44px targets and 16px field text. Keep layout constraints in the feature, and control colors and states in theme. Use FieldGroup for multiple controls sharing one label. Keep bare inputs in composite controls and toolbar search boxes so focus appears only once.

## Toolbars

Use `ui-tool` for a compact icon button with an accessible name. Use `ui-btn small` for a command with text and add `tight` when horizontal space is limited. Expose toggle, tab and disclosure state with aria-pressed, aria-selected and aria-expanded respectively. Use `ui-address` for a composite address field. Media overlays inherit their foreground from the viewer.

## Native equivalents

In `apps/mobile/src/ui`, use Field for labeled input, Input for a standalone field, Picker or Choice for options, Button for commands, IconButton for tools and Sheet for modal content. Keep touch targets at least 48 logical pixels. Composers and custom tools share fieldSurface and toolSurface with the standard controls. Use the current palette from useColors so a skin or system appearance change also updates open forms.
