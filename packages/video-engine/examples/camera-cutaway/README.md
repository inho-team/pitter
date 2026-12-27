# 렌즈 뒤에 무엇이 있을까요?

카메라 렌즈가 본체에서 떨어지면 카메라가 푸른 센서를 향해 다가갑니다. 마지막 문장에서 렌즈가 제자리로 돌아옵니다. 이 모형은 광축과 센서의 위치를 설명하기 위해 설계했습니다. 실제 제품의 치수, 잠금 장치나 분리 절차를 재현하지 않습니다.

## 검토본을 만듭니다

저장소 루트에서 실행합니다. 예제를 시험할 때 Sculta 0.4.7과 FFmpeg, FFprobe, Python 3.11 이상, 한국어 받아쓰기 모델과 화자 검사 환경을 사용했습니다. Pitter의 개발 CLI와 [집 PC 워커](../../scripts/worker/README.md)가 준비되어 있어야 합니다. DEVICE_ID와 TREE_ID에는 사용자가 선택한 GPU 장치와 해당 작업공간의 ID를 지정합니다.

```sh
set -e
node packages/video-engine/scripts/build.mjs
v="$PWD/packages/video-engine/out/bin/vengine"
example="$PWD/packages/video-engine/examples/camera-cutaway"
work=$(mktemp -d)
film="$work/film"
node "$example/create.mjs" "$film"
pnpm exec tsx packages/cli/src/main.ts video remote "$example/voice.json" \
  --host "$DEVICE_ID" --worktree "$TREE_ID" --out "$work/master.wav" --json > "$work/receipt.json"
"$v" narration split "$work/master.wav" "$film/episode.json"
"$v" check "$film/episode.json" --deep --themes "$work" --json
"$v" render "$film/episode.json" --themes "$work"
python3 "$example/verify.py" "$film" --retime "$v"
```

로컬에 같은 음성이 있으면 원격 합성 단계를 생략하고 해당 WAV를 분할합니다. 예제는 13.60초 분량의 전체 녹음 앞뒤에 각각 0.55초와 0.85초의 여백을 둡니다. 다른 녹음으로 바꾸면 문장 길이에 따라 재생 시간이 바뀝니다. 15초 검증을 다시 실행하려면 음성을 들어 보고 대본이나 앞뒤 여백을 조정합니다. 분할 명령이 종료 코드 3을 반환하면 일치도가 낮은 문장의 녹음과 받아쓰기 결과를 검토합니다.

## 장면을 수정합니다

- camera.sculta는 밀리미터 단위이며 +X가 렌즈를 향합니다. 본체 쪽 13개 부품은 고정돼 있고 렌즈 쪽 8개 부품은 96mm를 함께 움직입니다. 생성기는 본체와 렌즈의 접합면을 확인하고 렌즈가 지나가는 공간과 고정 부품의 경계 상자가 겹치면 중단합니다.
- 두 번째 문장이 시작하면 렌즈를 분리하고 세 번째 문장에 맞춰 센서를 확대합니다. 다섯 번째 문장에서 다시 조립합니다. create.mjs의 assembly와 camera_path는 문장 시각을 참조합니다. 편집할 때 렌즈가 빠진 시점의 화면과 센서가 가장 크게 보이는 시점의 화면을 모두 확인합니다.
- verify.py는 450프레임, 5개 자막의 원문과 시작·끝 시각, 음성 길이, 화면 밖으로 나간 글자와 렌더 기록의 해시를 검사합니다. --retime을 지정하면 임시 폴더에서 첫 번째 문장 뒤에 0.5초를 추가해 465프레임을 다시 렌더링합니다. 렌즈 분리, 센서 확대, 재조립의 중간 화면이 각각 15프레임 이동하는지 검사하며 원본 파일은 수정하지 않습니다.
