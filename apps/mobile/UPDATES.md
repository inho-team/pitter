# Mobile updates

The app runs locally without an Expo account. To link an existing Expo project, set
`PITTER_EXPO_PROJECT_ID` to its public UUID and `PITTER_EXPO_OWNER` to its owner.
Use the same public values in local release builds, Expo environments and GitHub
repository variables. The dynamic app config sets the update URL and project ID
together. Check the resolved configuration with `pnpm exec expo config --type public`
from this directory. Do not put tokens or signing credentials in app config.

Build the native app first. Development, preview and production profiles use
separate channels. Production uses an Android App Bundle and remote build
numbers. The local APK script checks the resolved production settings before
prebuilding. After native dependencies, permissions, config or modules change,
ship a new binary. The fingerprint prevents existing installations from loading
incompatible JavaScript. This includes the native device storage module.

To enable publishing, set the GitHub Actions secret `EXPO_TOKEN` and set
`PITTER_EXPO_UPDATE_ENABLED` to `true` only after installing a matching production
binary. Leave it unset to run verification without publishing. The workflow checks
mobile changes on main, skips potentially native pushes and serializes updates.
Manual dispatch on main publishes the selected runtime after verification. Re-running
a completed publish can create another update. Check the Expo dashboard first.
To roll back, republish the last known good update for the same runtime in Expo.
Disabling publication leaves already published updates available.

See [Expo Update setup](https://docs.expo.dev/eas-update/getting-started/),
[build profiles](https://docs.expo.dev/eas/json/) and [service limits](https://expo.dev/pricing).
