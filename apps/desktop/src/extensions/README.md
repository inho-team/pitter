# Desktop extension support

Each browser profile has its own persistent Electron session. The app loads Manifest V3 extensions after restoring that profile. Turning an extension off closes its popup and side panels and removes it from the session. Turning off extension support for the profile retires the partition. The next launch removes the retired partition.

## Upgrade

The first launch of a previously enabled profile reads its saved IDs, pins, installation metadata and profile-specific settings. The importer leaves the previous files intact. It uses the previous extension ID and partition so Chromium can reuse local storage. The sync API uses a separate, local JSON file per extension and profile. It does not send settings to another computer.

For an unpacked install, the original folder must still be available at the recorded version. If the previous loader supplied a public key, Pitter puts it into a private copy of the original manifest. Missing or changed sources stay disabled. Pitter never runs the previous loader's generated scripts. For a store install, turn the extension on to download a fresh package and review the requested access. Existing pins and saved data remain available.

Pitter checks the [CRX3 signed data](https://raw.githubusercontent.com/chromium/chromium/main/components/crx_file/crx3.proto) against both the extension ID and the [production publisher key](https://raw.githubusercontent.com/chromium/chromium/main/components/crx_file/crx_verifier.cc) before extracting the package. A failed verification or cancelled permission prompt leaves the extension disabled. Automatic store updates are unavailable.

## Compatibility

Pitter relies on Electron for content scripts and runtime messaging. The desktop host adds profile-scoped tab queries, creation and removal, toolbar actions, popup and options pages, simple context menus, side panels, cookie operations and local sync storage. Cookie access requires both the cookies permission and matching host access. An extension cannot select another profile's cookie store.

Static request blocking supports literal URL substrings or domain anchors, resource types and request domains on permitted HTTP and HTTPS hosts. The loader rejects unsupported rule formats and required native messaging, debugger, proxy and blocking web request permissions. There is no native host fallback. Dynamic rules, header rewriting, optional permission grants, extension keyboard commands and full Chrome API compatibility remain unsupported. Test an extension with a separate profile before relying on it.
