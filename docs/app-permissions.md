# App permissions and screen privacy

Open a device’s **App permissions** in Settings. A phone needs an unlocked administrator session. Choose a running app or enter its bundle identifier on macOS or process name on Windows. Matching ignores case. An identifier ending in `.*` covers the root and its dot-separated descendants.

- **Ask each time** is the default for new requests.
- **Allow reading only** lets a chat inspect windows and request screenshots. It cannot launch the app or send input.
- **Allow temporary control** skips ordinary approval cards for up to 24 hours. The deadline survives a restart. Foreground actions and explicit Windows executable paths still require review.
- **Block and hide on screen** blocks all AI access to that app. Leave the title empty to hide every window. To hide selected windows, enter literal text from their titles. For example, choose a browser and enter the name of your bank. No banking rule is inferred.

Each device has its own rules. A block takes priority over temporary control, then read-only access, then ordinary prompts. No rule overrides built-in blocks or emergency stop. Removing a rule restores the next matching rule. The device owner can also set future access from an approval card.

## Capture boundaries

The host receives built-in password and authentication app identifiers and the device’s custom exclusions. Only counts and secure-input status appear in viewer notices. Changing an exclusion reconnects the stream. Update the daemon and screen helper together. An older helper without masking support cannot start a protected stream.

On macOS, ScreenCaptureKit includes only reviewed windows. The helper refreshes that selection every 250 ms and checks windows subject to title rules before encoding each sample. Unknown owners are excluded. On Windows the helper compares sensitive window rectangles immediately before and after copying the primary display. It blacks out the rectangles before JPEG encoding and blacks out the whole frame if it cannot verify them or detects movement.

AI screenshots are withheld during secure input and whenever a sensitive app may overlap the target. The adapter does not provide reliable overlap geometry, so a running sensitive app can suppress screenshots even if it is behind the target. A timeline must withhold thumbnails without trusted capture-time evidence. Secure input alone does not disconnect the human viewer.

## Native verification

Use an isolated test desktop with synthetic data. Confirm that test windows remain hidden when opened, moved, renamed, minimized and restored. Inspect decoded frames during rapid changes and while secure input is active. Check a second viewer and a rule change during sharing. Automated fixtures check matching and message flow. They cannot prove pixel exclusion during native compositor transitions. Title rules cannot protect content before an app updates its title. For sensitive sessions, block the entire app.
