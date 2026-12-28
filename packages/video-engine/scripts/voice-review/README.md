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

### 먼저 들을 문장과 청취 결과를 정리한다

`d`는 key.json과 blind 폴더가 있는 비교 작업 경로다. 문장별 전사 결과와 녹음 해시를 대조한 뒤 같은 세션의 평가 화면을 추가한다. 숫자 항목에서 전사가 다른 경우, 두 후보 이상에서 전사가 다른 경우, 화자 일관성 경고가 있는 경우가 대상이다. 해당 문장의 세 후보를 모두 표시하며 어느 후보에 경고가 있었는지는 숨긴다.

```bash
python3 -B "$a/listening.py" "$d" --out "$d/blind/priority.html"
open "$d/blind/priority.html"
```

같은 화면에서 필터를 해제하면 전체 문장을 평가할 수 있다. 어떤 화면에서 내려받아도 입력한 전체 평가가 포함된다. 일관성을 판단하려면 같은 묶음의 나머지 문장도 들어야 한다. 다운로드한 평가 파일 경로를 RATINGS로 지정한다.

```bash
python3 -B "$a/listening.py" "$d" --ratings "$RATINGS" --out "$d/listener-1.json"
```

세 후보 모두 자연스러움, 일관성, 오독 여부를 입력한 문장만 목소리별 평균과 항목별 집계에 포함한다. 오독 판단 보류는 별도로 센다. 아직 비교가 끝나지 않은 문장도 메모와 오독 의심 기록은 review에 남는다. 선별 청취 점수를 전체 원고의 평가로 해석하지 않는다. 평가자마다 다른 결과 파일을 사용한다.

### 짧은 대사를 한 문장씩 다시 합성해서 비교한다

원래 Sohee 음성의 대본과 녹음 해시를 확인한다. 같은 낭독문으로 합성한 각 후보에 대해 같은 이름의 요청 JSON과 `-receipt.json`으로 끝나는 CLI 응답을 WAV 옆에 둔다. 각 후보만 교체해 30문장의 화자 일관성을 다시 검사한다. 이 도구는 녹음이나 청취 평가를 바꾸지 않는다.

```bash
python3 -B "$a/retakes.py" "$d" dialogue-2 "$t/single.wav" "$t/acting.wav" --out "$t/compare.json"
```

`voice.verdict`는 해당 문장의 검사 결과다. 1.5초 미만이라서 검사하지 못한 문장은 `UNMEASURED`로 표시한다. `overall`은 다른 문장까지 포함한 결과이므로 개별 녹음의 합격 여부를 판단하는 데 쓰지 않는다. `match`는 자동 전사 일치 여부이며 사람이 들은 결과와 다를 수 있다.
