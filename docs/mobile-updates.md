# Mobile release checklist

1. Verify the Expo account and production channel using the [mobile update guide](../apps/mobile/UPDATES.md).
2. Install a matching native build before enabling updates. A new project URL, permission, module or native dependency requires a new build.
3. For a JavaScript-only change, check the **Mobile update** run on main. If publication was skipped, inspect the reason before considering a manual run. Check the production channel for an existing update to avoid publishing twice.
4. Start the installed app online, allow the update to download, then restart and verify the change. Confirm that preview and development installations remain on their own channels.
