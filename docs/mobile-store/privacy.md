# Mobile privacy disclosure drafts

[Documentation](../README.md) · [Build and maintain Pitter](../README.md#build-and-maintain-pitter)

These are proposed answers for release review. A user-operated computer is the primary endpoint. This alone does not establish that the app collects no data. Confirm the production build, providers, retention and access before answering either questionnaire.

## Google Play Data safety

Use the [Play definitions](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) for each flow, including SDKs. Start with **Yes** for off-device collection pending review of exclusions. Use **App functionality** for pairing, remote work, updates and notifications. Examine the following categories separately.

| Candidate data | Required or optional | Draft treatment |
| --- | --- | --- |
| Device or other IDs | Registration for live use, push optional | Include persistent registration and native push identifiers where applicable. Check automated Firebase and update identifiers before marking optional. |
| Messages, photos and videos, files and docs, other user-generated content | Feature dependent | Sent to the selected computer or services used there. Check user-directed transfers and each recipient. Do not classify stored conversations as ephemeral. |
| App interactions, diagnostics and other app performance data | Configuration dependent | Check Expo update requests and release SDK behavior. Local render logs alone do not establish off-device collection. |
| Personal info | Depends on input | Device names and bot names can contain personal information. Check how recipients use them. No Pitter account signup is required. |

**Sharing** remains open. Document each provider's role and any qualifying service-provider or user-initiated exception before selecting No. **Encryption in transit** is expected for production pairing and sockets. Check every SDK and relay before claiming all traffic is encrypted. **Deletion** covers local disconnect and computer-side revocation separately. Do not promise account deletion or deletion of all remote files.

## Apple App Privacy

Apply [Apple’s collection and tracking definitions](https://developer.apple.com/app-store/app-privacy-details/) to developer and partner access beyond real-time processing. Do not choose **Data Not Collected** until this is resolved.

- **Identifiers → Device ID** is a candidate for push or SDK identifiers. Check persistent linkage to a device even without a user account.
- **User Content → Emails or Text Messages, Photos or Videos, Other User Content** are candidates if messages, names or attachments are accessible to the developer or partners beyond the request. Distinguish storage on the user's computer from partner retention.
- **Usage Data → Product Interaction** and **Diagnostics → Crash Data, Performance Data or Other Diagnostic Data** depend on release SDK and update delivery records. Review provider logs and retention.
- Proposed purpose for applicable categories is **App Functionality**. Mark linkage per recipient and identifier. The reviewed flows show no advertising or cross-company tracking purpose. Confirm **Tracking → No** against the shipped SDKs and service terms.

## Implementation evidence

Paths below are relative to [mobile](../../apps/mobile) unless otherwise linked.

| Flow | Observed behavior and review questions |
| --- | --- |
| Pairing | `app/connect.tsx`, `src/connection/pair-link.ts`, `api.ts` and `provider.tsx` use an HTTPS origin in release builds, a one-time code and editable device name. The computer issues a bearer token. The app uses authenticated HTTP requests and a WSS socket. [RemoteAccess](../../packages/server/src/remote/remote.ts) stores a token hash, device ID, name and timestamps. Review any configured tunnel or proxy separately. |
| Phone storage | `src/connection/device-vault.ts` stores the origin, token and name in Expo SecureStore with the iOS device-only unlocked option. `vault.ts` uses an installation marker to discard stale credentials. Drafts and unsaved edits in `src/state/device-drafts.ts`, preferences in `device-prefs.ts` and render errors in `src/ui/error-boundary.tsx` use separate local files. `src/ui/share-file.ts` uses a cache and system sharing. |
| Work and deletion | Commands, remote input, selected files and messages can reach the paired computer, its agents and configured services. `provider.tsx` attempts DELETE /api/v1/pair, stops the link, clears live state, rooms, message drafts and the upload queue, then clears the vault. Failed server contact requires separate revocation on the computer. Preferences including push opt-in, unsaved file edits, logs, exported copies and work on the computer can survive. Check storage failures and backups separately. |
| Push | `src/ui/push.tsx` obtains a native token and registers platform, token, language and, on iOS, the APNs environment with the computer. It renews on reconnect, on return to the app, every 15 minutes while connected and when the token changes, if enabled and permitted. The [sender](../../packages/server/src/remote/native-push.ts) uses APNs or FCM directly with configured keys. The [text builder](../../packages/protocol/src/push.ts) uses a localized template and possible bot name. Payloads include kind and applicable host, session, space or run IDs. Check lock-screen visibility. Conversation bodies and command text are absent from these templates. See [push setup](../phone-notifications.md). |
| Updates | `app.config.js`, `scripts/update-config.cjs` and `src/updates.ts` configure Expo update delivery with a project ID, runtime and channel. Checks may run at launch or foreground before pairing. Review IP addresses, request headers, installation IDs, retention and any native SDK initialization independently of notification permission. |
| External destinations | The policy button hands a fixed URL to the system browser. A visit can expose network metadata to the site. Review external links and user-selected share destinations separately from the paired channel. Desktop OAuth storage does not establish mobile storage behavior. |

## Permission cross-check

The existing [Expo configuration](../../apps/mobile/app.json) and [locale files](../../apps/mobile/locales) already supply camera (QR pairing with manual alternative), photo selection (chat attachments) and Face ID (optional system app lock) descriptions. The lock receives an authentication result. Notifications are optional and require system approval for alerts. Verify readiness and refusal behavior against the final binary.

Android blocks READ_EXTERNAL_STORAGE, WRITE_EXTERNAL_STORAGE, SYSTEM_ALERT_WINDOW and RECORD_AUDIO. Camera and image-picker microphone prompts are disabled. These settings do not preclude user-selected files. The [native configuration test](../../apps/mobile/test/native-start.test.ts) checks Expo plugin output. Recheck the signed manifest, privacy manifests and actual prompts before release.
