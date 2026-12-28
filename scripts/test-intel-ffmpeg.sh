#!/bin/bash
# Exercise both release paths without installing Homebrew or modifying its prefix.
set -euo pipefail
export GITHUB_ACTION_PATH="$PWD/.github/actions/ffmpeg"
RUNNER_TEMP=$(mktemp -d)
export RUNNER_TEMP
trap 'echo "Removing FFmpeg fixture $RUNNER_TEMP"; rm -rf -- "$RUNNER_TEMP"' EXIT
export GITHUB_ENV="$RUNNER_TEMP/env" GITHUB_OUTPUT="$RUNNER_TEMP/output"
export PATH="$RUNNER_TEMP/bin:$PATH" ACTION_HASH=test
cd "$RUNNER_TEMP"
mkdir -p bin opt Cellar/ffmpeg/bin Cellar/codec/lib
cat > bin/brew <<'BREW'
#!/bin/bash
case "$1" in
  update) ;;
  deps) echo codec ;;
  info) printf '{"formulae":[{"full_name":"codec","versions":{"stable":"1"},"revision":%s}]}\n' "${REVISION:-0}" ;;
  --prefix)
    if [[ -n "${2:-}" ]]; then echo "$RUNNER_TEMP/Cellar/$2"
    elif [[ "${INDEX_ONLY:-}" == true ]]; then echo /usr/local
    else echo "$RUNNER_TEMP"
    fi ;;
  install) echo install >> "$RUNNER_TEMP/installs" ;;
  *) exit 1 ;;
esac
BREW
printf '#!/bin/bash\necho x86_64\n' > bin/uname
printf '#!/bin/bash\ntest -s "$1" && test "$3" = x86_64\n' > bin/lipo
printf '#!/bin/bash\necho 15\n' > bin/sw_vers
cp bin/sw_vers bin/xcodebuild
cp bin/sw_vers Cellar/ffmpeg/bin/ffmpeg
cp bin/sw_vers Cellar/ffmpeg/bin/ffprobe
chmod +x bin/* Cellar/ffmpeg/bin/*
mkdir Cellar/ffmpeg/lib
for lib in avformat avcodec avutil swscale; do
  mkdir -p "Cellar/ffmpeg/include/lib$lib"
  echo header > "Cellar/ffmpeg/include/lib$lib/$lib.h"
  echo library > "Cellar/ffmpeg/lib/lib$lib.dylib"
done

INDEX_ONLY=true bash "$GITHUB_ACTION_PATH/key.sh"
grep -q '^key=intel-ffmpeg-x64-test-' "$GITHUB_OUTPUT"
INDEX_ONLY=true REVISION=1 bash "$GITHUB_ACTION_PATH/key.sh"
test "$(grep "^key=" "$GITHUB_OUTPUT" | sort -u | wc -l)" -eq 2
export KEY=test WARM=true HIT=false PROBE=false
prepare="$GITHUB_ACTION_PATH/prepare.sh"
bash "$prepare"
test "$(cat installs)" = install
mkdir opt/codec
export WARM=false HIT=true
PROBE=true bash "$prepare"
test -L opt/ffmpeg
test ! -L opt/codec
grep -Fxq "FFMPEG_DIR=$RUNNER_TEMP/pitter-ffmpeg-sdk/ffmpeg" "$GITHUB_ENV"
test "$(cat installs)" = install

unlink opt/ffmpeg
: > "$GITHUB_ENV"
: > pitter-ffmpeg-sdk/ffmpeg/lib/libavcodec.dylib
if PROBE=true bash "$prepare" > probe.log 2>&1; then exit 1; fi
test ! -L opt/ffmpeg
bash "$prepare"
test ! -L opt/ffmpeg
test -d opt/codec
test ! -s "$GITHUB_ENV"
test "$(grep -c install installs)" = 2
