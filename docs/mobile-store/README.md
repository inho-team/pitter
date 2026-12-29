# Prepare the mobile store review

[Documentation](../README.md) · [Build and maintain Pitter](../README.md#build-and-maintain-pitter)

Working draft for `dev.pitter.mobile`. Do not submit until the release owner resolves the open checks below. See [data declarations](privacy.md) for the evidence behind the answers.

## Store preview link

[Try a sample approval in your browser](https://inho-team.github.io/pitter/?demo=1&scenario=tour&viewport=mobile&lang=en). This preview uses the mobile web layout. It runs with sample data and resets on reload.

## Notes for reviewers

Open a fresh install and select **Try a demo without a computer**. You can decline camera access. No account, pairing code or computer is needed for this example.

1. The fictional paper-garden project has a request awaiting your decision.
2. Select **Review changes** to inspect the sample search.ts diff. Hide and reopen it, then choose **Allow test run (demo)**.
3. The status changes to Done and the sample test result appears. Choose **Restart demo** to repeat, or **Return to pairing** to leave. The demo simulates the decision locally. It cannot execute code or access a workspace.
4. On the pairing screen choose **Privacy policy** to read the bundled text offline.

Live work requires a reachable Pitter server on a computer you control. Use a Mac server with v0.5.0. Starting with v0.6.0, Windows x64 can also host the server. Pair with the server that holds your tickets. In the development app, add other computers individually in Settings. Each uses a separate phone credential. Automatic switching requires an unreachable server and no pending messages, drafts or uploads. Adding a server does not activate [computer sync](../peer-sync.md). Enable phone access there, display a pairing QR code, then scan it or enter the address and one-time code manually. Confirm the computer address and chosen phone name. The paired app opens the workspace and session lists. Available work depends on the computer. Open **More → Settings** for privacy, notifications, app lock and disconnect. The demo covers a sample review only. Confirm whether reviewers need a separate isolated live environment before submission.

## Release checklist

- [ ] Compare the signed bundle and package IDs, version and listing with the release build. Describe pairing without a Pitter account and the limits of the demo. Test the instructions in both languages with no saved credentials, camera denied and the network unavailable.
- [ ] Confirm disconnect while connected and offline. Check removal on the computer separately, including the push subscription. Check remaining local files and preferences against [the inventory](privacy.md).
- [ ] Compare cameraPermission, photosPermission and faceIDPermission in [app.json](../../apps/mobile/app.json), both [iOS locales](../../apps/mobile/locales), final system prompts and listing. Inspect the merged release manifest and SDK privacy reports. Test denial and revocation.
- [ ] Review the [declaration drafts](privacy.md) against production configuration and observed SDK traffic. Confirm operator name, contact, effective date, retention and deletion procedures before approving the policy.
- [x] Verify public access to [the Korean policy](https://pitter.iknow.run/privacy) and [the English section](https://pitter.iknow.run/privacy#en). Both returned HTTP 200 on December 27, 2026. Chromium and WebKit showed the requested language at a 390 px viewport.
- [ ] Before each submission, run `pnpm --filter @pitter/web check:mobile-policy` with Chromium and WebKit installed. This live check requires internet access. Confirm both store listing fields and open the browser buttons from the pairing screen's privacy page and the paired app's settings.
- [ ] Compare the published text with the bundled policy. Run `pnpm exec tsx apps/mobile/scripts/privacy-draft.ts > /tmp/pitter-mobile-privacy.html` to generate the app copy for review. Keep desktop diagnostics separate until the public policy covers them.
- [x] Capture and inspect the running demo in English and Korean on clean iOS 27.2 simulators. The [iPhone 16 Pro Max](screenshots/iphone) and [13-inch iPad Pro](screenshots/ipad) sets each contain three unscaled RGB PNGs per language from an unsigned Release build with an embedded bundle.
- [x] Capture and inspect the [Android phone set](screenshots/android) on a clean API 36 emulator in airplane mode. The Release build used an embedded bundle and a temporary test key. Each language has three 1080 × 1920 RGB PNGs, with the opaque alpha channel removed and no resizing.
- [ ] Before submission compare all captures with the current [Apple screenshot table](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) and [Play preview asset guidance](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en).

## Asset handoff

The [iOS icon](../../apps/mobile/assets/icon.png) is a 1024 × 1024 RGB PNG. The [Play listing icon](play-icon.png) is a 512 × 512 RGBA PNG. Both use the [vector master](../../apps/desktop/build/icon.svg) on its solid background. The transparent Android adaptive foreground and splash remain separate.

```sh
rsvg-convert -b '#111827' -w 1024 apps/desktop/build/icon.svg > apps/mobile/assets/icon.png
rsvg-convert -b '#111827' -w 512 apps/desktop/build/icon.svg > /tmp/pitter-play.png
xcrun pngcrush -q -c 6 /tmp/pitter-play.png docs/mobile-store/play-icon.png
```

For each locale capture the running tour at **request**, **expanded diff** and **completed**. Use native portrait PNGs without alpha. Target 1320 × 2868 for iPhone, 2064 × 2752 for iPad (tablet support is enabled) and 1080 × 1920 for a Play phone. Use a matching simulator or emulator display with synthetic data only. Keep the demo label visible. Reject captures with private notifications, camera feeds, addresses, device names, account details, tokens, debug overlays or clipped text. Do not resize website images or substitute mock renderings. Check the console for any additional device classes.
