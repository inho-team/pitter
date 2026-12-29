# Mobile updates

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

## Check the Expo project

The app is linked to `@iknow-dev/pitter` in app.json. Local development does
not require an Expo login. The dynamic app config derives the update URL from
the public project ID. To use a different project, override both
`PITTER_EXPO_PROJECT_ID` and `PITTER_EXPO_OWNER` in local builds, Expo
environments and GitHub repository variables. Verify the owner and ID with
`eas project:info` after login. Check the resolved configuration with `pnpm exec expo config --type public`
from this directory. Do not put tokens or signing credentials in app config.

## Match the native build

Build the native app first. Development, preview and production profiles use
separate channels. Production uses an Android App Bundle and remote build
numbers. The local APK script checks the resolved production settings before
prebuilding. After native dependencies, permissions, config or modules change,
ship a new binary. The fingerprint prevents existing installations from loading
incompatible JavaScript. This includes the native device storage module.

See the [local dry run and release checklist](../../docs/mobile-updates.md) before enabling publication.

## Configure publication

Publishing requires an explicit GitHub repository variable
`PITTER_EXPO_PROJECT_ID` matching the installed build, even for the default
project. Set the GitHub Actions secret `EXPO_TOKEN`. Record the installed
production binary's full source commit in `PITTER_MOBILE_BASE_SHA` and check
its channel and runtime before setting `PITTER_EXPO_UPDATE_ENABLED` to `true`.

Android publication uses the same Firebase client as the signed AAB. Store the
Android client JSON in the Actions secret `PITTER_ANDROID_GOOGLE_SERVICES_JSON`.
Record the exact value of `base/assets/fingerprint` from the installed AAB in
`PITTER_ANDROID_RUNTIME`. Verify it against the Play build number and source.
A missing or different runtime stops publication. Check the build inputs before
rebuilding. This workflow publishes only to Android.

## Publish or roll back an Android update

Publish a stable GitHub release tagged `mobile-ota-vX.Y.Z` on a reviewed main
commit with successful push CI. Use `--latest=false` to preserve the desktop
latest release. Main pushes, desktop releases and prereleases do not publish OTA.
Check Expo before any retry to avoid duplicate updates.
To roll back, republish the last known good update for the same runtime in Expo.
Disabling publication leaves already published updates available.

See [Expo Update setup](https://docs.expo.dev/eas-update/getting-started/),
[build profiles](https://docs.expo.dev/eas/json/) and [service limits](https://expo.dev/pricing).
