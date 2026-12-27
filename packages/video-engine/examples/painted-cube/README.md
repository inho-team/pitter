# 색이 안 묻은 조각은 몇 개일까요?

칠한 나무토막을 가로, 세로, 높이로 자르면 어떤 조각에 색이 남을까요? 본편은 처음에 세 칸으로 자른 뒤 꼭짓점과 모서리, 면의 중심, 내부를 구분합니다. 마지막에는 한 변을 네 칸과 다섯 칸으로 나누고 일반식을 확인합니다. 쇼츠는 정답의 개수를 알려 주고 위치를 찾는 질문으로 마칩니다.

## Mac에서 재현하는 방법

저장소 루트에서 실행합니다. Yuna 음성, FFmpeg와 FFprobe, 엔진의 한국어 받아쓰기 모델과 화자 검사 환경이 필요합니다. 예제의 GLB와 장면은 직접 생성합니다. 노드 이름은 각 축의 음의 방향, 내부, 양의 방향을 a, b, c로 구분합니다. 생성기는 각 종류의 조각 수와 칠한 면의 합을 검산합니다.

```sh
set -e
node packages/video-engine/scripts/build.mjs
v="$PWD/packages/video-engine/out/bin/vengine"
example="$PWD/packages/video-engine/examples/painted-cube"
work=$(mktemp -d)
film="$work/film"
node "$example/create.mjs" "$film"
say -v Yuna -r 142 -o "$work/master.aiff" -f "$example/script.txt"
ffmpeg -v error -i "$work/master.aiff" -ar 48000 -ac 1 -c:a pcm_s16le -bitexact "$work/master.wav"
"$v" narration split "$work/master.wav" "$film/episode.json" || test "$?" = 3
"$v" shorts "$film/episode.json" --from n01 --to n07 --out "$film/short/episode.json"
for dir in "$film" "$film/short"; do
  "$v" check "$dir/episode.json" --deep --themes "$work" --json
  "$v" render "$dir/episode.json" --themes "$work" --out "$dir/out.mp4"
done
node "$example/verify.mjs" "$film"
```

분할 명령이 상태 코드 3을 반환하면 음성 파일은 생성됐지만 일치도가 낮은 문장이 있습니다. audio/split.json과 해당 문장의 WAV를 함께 확인합니다. 세로 편집본은 상위 폴더의 음성과 모델을 참조하므로 두 폴더를 함께 보관합니다.

세로 제목은 text의 screen_space를 켜서 화면 전체에 배치합니다. 기본 좌표계는 기존 가상 캔버스를 유지합니다. 세로 model3d 장면에서는 화면 높이의 80%에 자막 중심이 옵니다. 이 위치에 다른 하단 문구가 있으면 겹치는지 확인합니다. 화면 중앙에서 벗어난 대상이나 화각 제한에 걸리는 카메라는 따로 조정합니다.

검사 도구는 영상 해시, 프레임률, 음성 길이 차이, SRT와 대본, 로그에 기록한 글자 경계를 대조합니다. 렌더링한 두 파일은 검토용입니다. 실제 발음, 숫자 읽기, 시선 이동과 구도는 사람이 확인합니다.
