# Optional GitHub account and public reports

You can still prepare a masked report and open GitHub without connecting an account. For long reports, copy the preview and paste it into the issue form. Pitter never sends a report automatically.

## Connect an account

On a configured server, open **Settings → Privacy and diagnostics → GitHub account** on the computer or **Settings → GitHub account** on a paired phone. You can also connect while reviewing a report. Select **Connect GitHub**, open [GitHub device activation](https://github.com/login/device) in your browser and enter the code shown by Pitter. Do not enter a code supplied by another person. A paired device must open the admin lock to manage the connection.

One account is shared across this computer's paired devices. The profile shows the GitHub username and loads the avatar directly from GitHub. GitHub therefore receives an image request from each viewing device. This identity is separate from device pairing and project GitHub CLI accounts. The server reads only your account ID, username and avatar URL from the profile response. The host stores the profile and tokens together in a sealed file. Without secure storage, the login lasts only for this server process.

Select **Disconnect GitHub** to cancel sign-in and remove saved credentials. To revoke the grant at GitHub, follow **Review access on GitHub**. Disconnecting does not remove published issues.

## Publish a report

1. Choose **Report a bug**, write a title and description, then review the entire masked preview. Edit it if it still contains private information.
2. Consent to sharing the report publicly. To finish in a browser, use **Open on GitHub**. When a report bot is configured and an account is connected, review the direct submission preview including the exact GitHub credit.
3. **Publish issue now** sends the masked title and that preview to the public [Pitter issue tracker](https://github.com/inho-team/pitter-releases/issues). Anyone can read it. The bot adds the bug and user-report labels. Open the returned issue number to check it.

Each device can submit five times per hour. Identical title and body pairs are blocked across devices for 24 hours. The host keeps only hashes and timestamps for these checks. When the result of a write is uncertain, check the issue list before trying again. No attachments are sent through the direct action.

## Operator setup for a self-hosted test build

The account and bot features are off by default. Register these applications separately. Keep private keys outside the repository, app bundle and shared folders. Only a trusted operator of the target repository should run the local bot. Do not distribute a signing key to other installations.

- Register a GitHub OAuth App, enable [device flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) and set the server's `PITTER_GITHUB_CLIENT_ID` to its public client ID. Pitter requests only `read:user` and rejects additional grants. No client secret is bundled. If GitHub returns expiring credentials, the host attempts refresh when the token is needed within its last minute. Sign in again if refresh is unavailable.
- For direct submission, register a separate GitHub App with only Issues read and write access. Install it only on `inho-team/pitter-releases`. Create the `user-report` label and check that `bug` exists. Set `PITTER_REPORT_APP_ID`, `PITTER_REPORT_INSTALLATION_ID` and `PITTER_REPORT_KEY_FILE` on the host. The last value is the path to a private PEM file readable only by the host user. Restart Pitter. It requests a new [installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) limited to that repository and issue writes for each submission.

A project-operated relay and the corresponding website and store privacy declarations are separate release work. Before enabling this for public builds, verify the registered applications, private key protection, account revocation, public labels and disclosures with the repository owner.
