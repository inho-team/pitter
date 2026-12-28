set -euo pipefail
test "$(uname -m)" = x86_64
test "$(brew --prefix)" = /usr/local
echo "started=$(date +%s)" >> "$GITHUB_OUTPUT"
brew update
export HOMEBREW_NO_AUTO_UPDATE=1
# Only runtime dependencies need to be present on a fresh release runner.
list="$RUNNER_TEMP/pitter-formulae"
brew deps --formula ffmpeg > "$list"
echo ffmpeg >> "$list"
# Only direct opt children can be linked on the runner.
if grep -Ev '^[a-zA-Z0-9][a-zA-Z0-9@+_.-]*$' "$list"; then exit 1; fi
digest=$(
  {
    sw_vers -productVersion
    xcodebuild -version
    xargs brew info --json=v2 --formula < "$list" | node -e '
      const { formulae } = JSON.parse(require("fs").readFileSync(0, "utf8"))
      console.log(JSON.stringify(formulae.map(f =>
        [f.full_name, f.versions.stable, f.revision, f.version_scheme, f.ruby_source_checksum]
      ).sort()))
    '
  } | shasum -a 256 | cut -d' ' -f1
)
echo "key=intel-ffmpeg-x64-$ACTION_HASH-$digest" >> "$GITHUB_OUTPUT"
