/** Where the latest release is published. release.yml uploads the files under the names used below. */
export const LATEST = 'https://github.com/inho-team/pitter-releases/releases/latest/download/'

/**
 * Downloads the latest install bundle and runs it. Each run uses a new folder, compares the download with the
 * published checksum, and stops at the first failure, so files from an earlier run are never started.
 * A browser download would be quarantined on macOS and blocked from running, so both use curl.
 * The screen shows repeated spaces as one, so a command must not depend on them.
 * scripts/check-install-command.mjs runs these in CI.
 */
export const INSTALL_COMMANDS = {
  windows: [
    `& { $ErrorActionPreference='Stop'; $u='${LATEST}'; $f='pitter-background-win-x64.zip'`,
    `$d=Join-Path $env:TEMP "pitter-$([guid]::NewGuid())"; $null=mkdir $d`,
    `curl.exe -fL "$u$f" -o "$d\\$f"; curl.exe -fL "$($u)BACKGROUND-SHA256SUMS" -o "$d\\sums"`,
    `$h=(Get-FileHash "$d\\$f").Hash; if (-not (Select-String "^$h +$f" "$d\\sums" -Quiet)) { throw 'The download is damaged. Run the command again.' }`,
    `Expand-Archive "$d\\$f" $d; & "$d\\pitter-background\\node.exe" "$d\\pitter-background\\daemon.mjs" install }`,
  ].join('; '),
  mac: [
    `(u='${LATEST}'; f=pitter-background-mac-arm64.zip; d=$(mktemp -d) && cd "$d"`,
    `curl -fL "$u$f" -o "$f" && curl -fL "\${u}BACKGROUND-SHA256SUMS" -o sums`,
    `grep -F "$f" sums > sum && shasum -a 256 -c sum`,
    `unzip -q "$f" && pitter-background/runtime/node pitter-background/daemon.mjs install)`,
  ].join(' && '),
} as const
