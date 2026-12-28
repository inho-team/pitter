set -euo pipefail
started=${STARTED:-$(date +%s)}
sdk="$RUNNER_TEMP/pitter-ffmpeg-sdk"
list="$RUNNER_TEMP/pitter-formulae"
verify="$GITHUB_ACTION_PATH/verify.sh"
if [[ -n "$KEY" ]]; then
  export HOMEBREW_NO_AUTO_UPDATE=1
fi

# Homebrew libraries reference absolute opt paths. Never replace a runner's existing kegs.
if [[ "$HIT" == true && -n "$KEY" ]]; then
  opt="$(brew --prefix)/opt"
  linked=()
  ready=true
  while IFS= read -r name; do
    if [[ ! -d "$sdk/$name" ]]; then
      ready=false
      break
    fi
    if [[ ! -e "$opt/$name" && ! -L "$opt/$name" ]]; then
      if ! ln -s "$sdk/$name" "$opt/$name"; then
        ready=false
        break
      fi
      linked+=("$name")
    fi
  done < "$list"
  if [[ "$ready" == true ]] && bash "$verify" "$sdk/ffmpeg"; then
    echo "FFMPEG_DIR=$sdk/ffmpeg" >> "$GITHUB_ENV"
    echo "Reused Intel FFmpeg in $(( $(date +%s) - started ))s"
    exit 0
  fi
  for name in ${linked[@]+"${linked[@]}"}; do
    if [[ "$(readlink "$opt/$name")" == "$sdk/$name" ]]; then
      echo "Removing temporary link $opt/$name"
      unlink "$opt/$name"
    fi
  done
  echo "::warning::Cached FFmpeg failed validation."
fi

if [[ "$PROBE" == true || ("$WARM" == true && ("$HIT" == true || -z "$KEY")) ]]; then
  echo "::error::Intel FFmpeg cache unavailable or invalid. Check the key and remove any broken cache entry."
  exit 1
fi

log="$RUNNER_TEMP/pitter-ffmpeg.log"
if ! brew install ffmpeg 2>&1 | tee "$log"; then
  test "$(uname -m)" = x86_64
  # The Intel runner already provides Python's idle3.15.
  grep -Fq 'Could not symlink bin/idle3.15' "$log"
  test -L /usr/local/bin/idle3.15
fi
bash "$verify" "$(brew --prefix ffmpeg)"
echo "Installed FFmpeg in $(( $(date +%s) - started ))s"

if [[ "$WARM" == true ]]; then
  mkdir "$sdk"
  while IFS= read -r name; do
    keg=$(cd "$(brew --prefix "$name")" && pwd -P)
    cp -R "$keg" "$sdk/$name"
  done < "$list"
  bash "$verify" "$sdk/ffmpeg"
fi
