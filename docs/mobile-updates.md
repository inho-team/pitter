# Mobile release checklist

1. Verify the Expo account and production channel using the [mobile update guide](../apps/mobile/UPDATES.md).
2. Install a matching native build before enabling updates. A new project URL, permission, module or native dependency requires a new build.
3. For a JavaScript-only change, check the **Mobile update** run on main. If publication was skipped, inspect the reason before considering a manual run. Check the production channel for an existing update to avoid publishing twice.
4. Start the installed app online, allow the update to download, then restart and verify the change. Confirm that preview and development installations remain on their own channels.

## Local dry run

Run these checks at the repository root. They neither authenticate with Expo
nor publish an update. Replace the revisions with the before and after commits
of the **entire push** when it contains more than one commit.

```sh
node --test apps/mobile/scripts/update-config.test.cjs
node apps/mobile/scripts/update-config.cjs
node apps/mobile/scripts/update-plan.cjs HEAD^ HEAD
```

The Mobile update workflow checks pushes to main that touch `apps/mobile/`.
The planner reports one of three results.

- `ready` means bundle code or assets changed under `app/`, `src/` or `assets/`.
  Publishing still requires the [project settings and release credentials](../apps/mobile/UPDATES.md).
- `skip` means there is no bundle change, for example a test or documentation edit.
- `native` blocks automatic publication. Review the lockfile, dependencies,
  permissions, modules, plugins, build settings and native resources such as
  icons and OS translations. Unknown mobile inputs also stop automatic publication.

The planner compares one push at a time. After a native change, disable
`PITTER_EXPO_UPDATE_ENABLED` until a matching production binary is installed,
even if the next push contains only JavaScript. Check the project, channel and
runtime fingerprint before enabling updates again.

Manual runs on main bypass the push comparison. Check the publish job separately
from verification and confirm the release time in the installed app.
