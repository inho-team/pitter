# Mobile interaction API

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

## Configure a sheet

Import `Sheet` from `src/ui/sheet`. Pass `visible`, `onClose`, children, optional `title`, optional fixed `actions`, and optional `detents` and `initialDetent`. Default detents are `['medium', 'large']`. For a short menu use `['content-fit', 'large']`. Pass plain content. Sheet owns scrolling, insets, keyboard avoidance, drag, dismiss and snap feedback. Keep it mounted while changing visible for programmatic exit animation.

## Provide feedback

Import `haptics` from `src/ui/haptics`. Call `select()` once on accepted send or stop, `grab()` once on long press, and `success()` or `error()` once for the visible result. No calls on stream updates. A new native build is required for vibration. Older binaries continue without it.

Import `Surface` from `src/ui/press` for a scaling Pressable with a static style. For a 38 pt circle supply `hitSlop={5}`. Use `PRESS`, `MOTION`, `SIZES` and `concentricRadius(parent, inset)` from `src/ui/tokens`.

## Prevent dismissal during an action

While an action cannot be interrupted, pass `dismissible={false}` to disable dragging, tapping the scrim, the close button and Android back. Re-enable dismissal when the action settles.

## Native integration checks

- Build a new binary and confirm ExpoHaptics is linked and Android merges the module's VIBRATE permission.
- Open a long prompt. Expand it, scroll, then drag down at the top. Check that dragging within a scrolled list leaves the sheet in place.
- Focus a field, dismiss the keyboard, rotate, then close via scrim, Android back and the close button. Confirm the app lock hides the modal.
- Check that a screen reader opens the large sheet without vibration. With reduced motion, expect a 100 ms fade and only result or warning vibration.
- Disable haptic feedback in Settings, restart and check that all events stay silent.
