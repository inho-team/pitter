# Google Drive delivery checklist (#648)

This tracks the [approved design](../specs/2026-12-26-pitter-google-drive-design.md).
The user chose full Drive scope, one account, a phone unlock for each opening and agent access only within selected folders. Keep those decisions through all stages. Revisit the provisional choices below after each installed build.

## First increment

- [x] Desktop owns PKCE and refresh. The packaged Mac app uses a separate client file picker and `google-drive.enc`. Calendar keeps its existing scope and file. Without secure storage, Drive sign-in fails before launching the browser.
- [x] Server exposes authenticated POST requests under `/api/v1/drive`. Only the local app can call `connect` and `disconnect`. The `open` response contains only connection and management flags. Each phone opening uses one admin unlock. Other admin tools retain their usual timeout.
- [x] Test local agent policy against current parent IDs, shortcuts, moved items and cycles. The host stores grants by folder ID and clears grants on disconnect. The closest matching folder wins. Agent access starts off.
- [x] The web Connections panel opens Drive on desktop and phone. The phone prompts even when an earlier admin unlock is cached. Closing a view retires that grant for Drive. File calls require the same device and an open, unexpired grant. Desktop settings manage access and link to the [Google access page](https://myaccount.google.com/connections).
- [x] DriveFiles supports ID-based navigation, paginated folder search, shared views, trash and restore, exports and single-file transfers. Uploads use a Google resumable session for a single PUT. A new upload creates a separate item. File replacement has its own action.
- [x] The local `pitter drive` command and skill support listing grants, listing and searching one folder, info, downloads, uploads, folder creation, replacement, move and trash. Agents cannot change grants or sharing. The Mac asks for approval for each agent write, including all uploads and folder creation, because public visibility is not yet verified. Recheck versions and parent grants after approval. Do not assume that a shared folder is private.

Use a packaged Mac host with a separate OAuth desktop client JSON. In Connections, open Drive and choose Connect Google Drive. Choose a folder, expand Drive settings and select an agent permission. Run `pitter drive ls` to find its ID. Choosing no grant removes the explicit rule for that folder. Grants inherited from an ancestor still apply.

## G0 checks with a test account

The account owner must create a Personal project and desktop client and consent in the browser. Use only a new test folder, print deletion targets first and keep credentials and file details out of reports. Record results here before refining the later stages. G1 can proceed during the seven-day wait.

- [ ] Desktop checks whether Google grants full Drive scope without verification or a warning and whether refresh still works after seven days.
- [ ] Transfers checks resume after restart and completion detection when the final response is lost.
- [ ] Files checks whether replacement preserves links, sharing and older versions.
- [ ] Files tests pre-generated IDs against duplicate retries and checks trash permissions in Shared with me and shared drives.

## Remaining stages

- [ ] G1 files team verifies shared drive capabilities and organization against real data, adds recursive folder transfers, handles duplicate local names, skips shortcuts during recursion and virtualizes large listings.
- [ ] G1 transfers team adds restart recovery with sealed session URLs, partial-range download, checksum checks, retry backoff and source/version conflict handling. Simulate expired sessions, interrupted chunks, changed sources, 401, 403, 429 and 5xx responses without Google in CI. Inspect logs, storage and responses for secrets. Retest SFTP and Calendar.
- [ ] G1 UI team adds the two-pane desktop queue and a native Expo client. Test phone relocking and device file sharing on both platforms.
- [ ] G1 QA runs pnpm check, tests widths 390, 820 and 1440, iOS and Android, and measures memory around a 1 GB transfer. Transfer a folder and a 1 GB file from both clients, resume an interrupted desktop transfer and restore a trashed file.
- [ ] G2 server and CLI verify private and public destination detection, retries and approvals in an installed build. Revisit provisional local-only access and the extra prompts for private uploads after usage feedback.
- [ ] G3 video team adds opt-in, retryable uploads with one link per completed render. Ask the user about per-channel default folders before implementation.

Keep continuous sync, native document editing and permanent deletion out of the initial release. Revisit multiple accounts after the first release.
