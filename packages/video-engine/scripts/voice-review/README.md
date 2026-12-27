# 한국어 낭독 비교

저장소 루트에서 실행한다. 설치된 macOS 음성 두 개와 Pitter에 등록된 PC의 Sohee가 같은 원고를 읽는다. Python 3.10 이상, FFmpeg, whisper-cli, 엔진의 Whisper 모델, 화자 검사에 필요한 uv 캐시와 모델이 있어야 한다. 아래의 HOST와 WORKTREE는 원격 GPU PC의 Pitter 식별자로 설정한다.

```bash
set -e
d=$(mktemp -d)
a="$PWD/packages/video-engine/scripts/voice-review"
v="$PWD/packages/video-engine/out/bin/vengine"
python3 -B "$a/prepare.py" "$d"
pnpm exec tsx packages/server/scripts/voice-benchmark.ts "$d/mac" Yuna 'Flo (한국어(한국))' --spoken
for i in 0 1; do
  src=$(node -p "require('$d/mac/results.json').summary[$i].audioDir")
  python3 -B "$a/audit.py" "$src" "$d/mac$i.json"
done
for g in numbers names sounds long emotion dialogue; do
  p="$d/$g"
  pnpm exec tsx packages/cli/src/main.ts video remote --host "$HOST" --worktree "$WORKTREE" --json "$p/request.json" --out "$p/master.wav" > "$p/receipt.json"
  "$v" narration split "$p/master.wav" "$p/episode.json" || { code=$?; test "$code" = 3 || exit "$code"; }
done
python3 -B "$a/audit.py" "$d" "$d/sohee.json" --remote
python3 -B "$a/compare.py" "$d"
python3 -B "$a/blind.py" "$d"
open "$d/blind/index.html"
```

종료 코드 3은 파일이 생성됐지만 정렬 점수가 낮은 문장이 있다는 뜻이다. 비교할 때는 오류 사례도 보존한다. compare.py는 따로 전사한 파일에서 이웃 문장의 글자가 네 글자 이상 넘어간 흔적을 찾는다. 공백과 일반 문장 부호를 제외한 전사 일치는 발음의 정확성을 보장하지 않는다.

평가자에게는 blind 폴더만 제공한다. 음량은 각 파일에 일정한 이득을 적용해서 −23 LUFS에 맞춘다. 원본 해시가 달라지거나 음량 오차가 0.5 LU를 넘거나 최대 음량이 −1 dBTP를 넘으면 생성을 중단한다. 오류를 수정한 뒤에는 새 출력 경로를 사용한다. 파일을 직접 연 브라우저의 저장 정책에 따라 평가가 사라질 수 있으므로 JSON을 내려받는다. 평가 JSON과 key.json의 session이 같은지 확인한 뒤 clips의 키에 해당하는 평가를 읽는다. 실제 출고 승인에는 원본 녹음 검토가 필요하다.

### 금액을 다시 합성할 때

화면 원고가 ‘구독료는 한 달에 12,900원입니다.’인데 전사에 ‘달에만 2,900원’이 나오면 해당 에피소드의 voices.json에서 그 문장의 spoken을 ‘구독료는 한 달에 일만 이천구백 원입니다.’로 바꿔 들어 본다. 다른 문장 설정은 유지한다. 원격 합성에서는 text를 뺀 speech 요청과 함께 `--episode`와 `--line`을 지정한다. 대화에서는 `--speaker`도 지정한다. `video patch`로 별도 사본에 적용하고 기존 녹음과 비교한다. 이때 바뀐 문장은 같은 낭독문을 사용한 최초 비교 집계에서 제외하고 별도 결과로 기록한다.
