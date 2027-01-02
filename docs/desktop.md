# Choose a Pitter server

[Documentation](README.md) · [Connect devices](README.md#connect-devices)

Use the [installer table](../README.md#다운로드와-설치) to find your desktop build. If Pitter stops opening after an update, follow the [recovery procedure](desktop-release.md#recover-a-previous-version).

## Run locally or connect to another computer

Since v0.6.0, a new Mac or Windows x64 installation starts a local server. An upgrade preserves a saved remote connection, including one from a v0.5.0 Windows client.

1. On Windows, right-click the Pitter tray icon. On macOS, open the Pitter menu.
2. Choose **Run Server on This Computer…** to use local data or **Connect to Another Computer…** to use a remote server.
3. Confirm the change, quit Pitter completely, and reopen it.

If the menu item is missing, check for `PITTER_REMOTE` or `PITTER_REMOTE_URL` in the launch environment. `PITTER_REMOTE=1` selects remote mode and `PITTER_REMOTE=0` selects local mode.

Switching servers leaves each database in place. Pitter listens on `127.0.0.1:47800` by default. Local data lives in `%APPDATA%\Pitter` on Windows and `~/Library/Application Support/Pitter` on macOS. Before enabling [computer sync](peer-sync.md), review which existing records the group will receive.

## Connect a phone or another desktop

For Tailscale access, install and sign in to Tailscale on both devices. On Windows, install Tailscale in its default location or add its executable folder to `PATH`. You can also configure Cloudflare Tunnel for remote access.

Register a trusted phone with the server's one-time QR code. A paired phone can run terminal commands and change or delete files without another PIN or passkey prompt. Revoke a lost device immediately on each server. See [phone registration and failover](peer-sync.md#phone-access) and [notification keys](phone-notifications.md).

## Share a screen

On macOS, enabling screen sharing and granting Screen Recording permission lets registered devices view the screen without a new prompt on each connection. Accessibility permission also allows keyboard and mouse control. Turn off screen viewing in settings to stop remote viewing.

If a linked computer runs another version of the background app, its row in settings shows the command that updates it.

On Windows, update the daemon and enable screen sharing in settings. For each request, choose **View only** to show the primary screen or **Allow control** to permit mouse and keyboard input. Stop sharing in the sharing window.

To stop a local agent controlling apps on Windows, press **Ctrl+Alt+Shift+F10**. Pitter blocks control if it cannot register the shortcut.

## Set up optional tools

- On Windows 11, configure Windows Hello to view saved passwords. Pitter does not directly import protected Chromium passwords or cookies.
- On macOS, install FFmpeg with `brew install ffmpeg`. Windows installers include the video engine, FFmpeg, and FFprobe. For narration, install `whisper-cli` and `uv`. For 3D generation, install `sculta`. Add the tools to `PATH`.
- Connect Android devices on Windows. To use an iOS simulator, connect a Mac with Xcode and choose the simulator in the device list.
