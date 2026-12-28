set -euo pipefail
prefix=$1
for tool in ffmpeg ffprobe; do
  lipo "$prefix/bin/$tool" -verify_arch "$(uname -m)"
  "$prefix/bin/$tool" -version
done
for lib in avformat avcodec avutil swscale; do
  test -s "$prefix/include/lib$lib/$lib.h"
  lipo "$prefix/lib/lib$lib.dylib" -verify_arch "$(uname -m)"
done
