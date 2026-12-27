# Mobile updates

The app is linked to `@iknow-dev/pitter` in app.json. Local development does
not require an Expo login. The dynamic app config derives the update URL from
the public project ID. To use a different project, override both
`PITTER_EXPO_PROJECT_ID` and `PITTER_EXPO_OWNER` in local builds, Expo
environments and GitHub repository variables. Verify the owner and ID with
`eas project:info` after login. Check the resolved configuration with `pnpm exec expo config --type public`
from this directory. Do not put tokens or signing credentials in app config.

Build the native app first. Development, preview and production profiles use
separate channels. Production uses an Android App Bundle and remote build
numbers. The local APK script checks the resolved production settings before
prebuilding. After native dependencies, permissions, config or modules change,
ship a new binary. The fingerprint prevents existing installations from loading
incompatible JavaScript. This includes the native device storage module.

See the [local dry run and release checklist](../../docs/mobile-updates.md) before enabling publication.

Publishing requires an explicit GitHub repository variable
`PITTER_EXPO_PROJECT_ID` matching the installed build, even for the default
project. Set the GitHub Actions secret `EXPO_TOKEN` and set
`PITTER_EXPO_UPDATE_ENABLED` to `true` only after installing a matching production
binary. Leave it unset to run verification without publishing. The workflow checks
mobile changes on main, skips potentially native pushes and serializes updates.
Manual dispatch on main publishes the selected runtime after verification. Re-running
a completed publish can create another update. Check the Expo dashboard first.
To roll back, republish the last known good update for the same runtime in Expo.
Disabling publication leaves already published updates available.

See [Expo Update setup](https://docs.expo.dev/eas-update/getting-started/),
[build profiles](https://docs.expo.dev/eas/json/) and [service limits](https://expo.dev/pricing).
