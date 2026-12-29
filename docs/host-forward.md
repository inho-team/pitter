# Open a service on a registered device

[Documentation](README.md) · [Connect devices](README.md#connect-devices)

## On a paired phone

Take control of the browser space or borrow a personal tab. Open a localhost address and choose the device beside the address bar. The current device appears beside **localhost**. Choose **Open on this computer’s localhost** to return to the computer running Pitter. Each device has separate browser storage.

## On the server computer

Run `pitter host list` first. Replace `mini` in the second command with a registered device’s ID or unique name.

```sh
pitter host list
pitter host forward mini 5173 --local 18080 --minutes 30
```

Keep the forwarding command running. It prints a private HTTP URL with a fresh Basic password. Use the URL on the same computer, from the same OS account, with a client that supports Basic credentials in URLs. Avoid saving it in shell history or sharing it. The listener binds only to `127.0.0.1`. Opening that URL directly on a phone would contact the phone itself. Use the Pitter browser on the phone.

Without `--local`, Pitter tries the requested port and falls back to a free one if busy. Pitter reserves its own ports. A forward lasts 15 minutes by default and at most 120 minutes. Press Ctrl-C to stop it early. Closing Pitter or removing the device also closes the forward.

Run `pitter host forward list --json` in another terminal for the active forwards, total request counts and the last 100 completed requests per forward. Logs contain timestamps, methods and status codes. Pitter keeps this information in memory only.
