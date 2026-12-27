import type { Row } from '../lookup.js'

export const render: Row[] = [
  [
    'The last frame will hold for {0*}s. The scene lasts {1*}s and the clip covers {2*}s.',
    '마지막 프레임이 {0}초 동안 정지합니다. 장면은 {1}초이고 클립은 {2}초입니다.',
  ],
  // vengine-encode/src/convert.rs
  ['invalid RGBA frame size: {0*}, {1*} bytes', 'RGBA 프레임 크기가 잘못됐다: {0}, {1}바이트'],
  ['cannot create the color converter', '색상 변환기를 만들 수 없다'],
  ['unexpected number of rows from YUV conversion: {0*}/{1*}', 'YUV 변환 행 수가 다르다: {0}/{1}'],
  // vengine-encode/src/lib.rs
  ['unsupported encoder: {0*}', '지원하지 않는 인코더입니다. {0}'],
  ['{0*} check failed: {1*}', '{0} 검사 실패: {1}'],
  ['failed to set up the frame socket: {0*}', '프레임 소켓 설정 실패: {0}'],
  ['no loudnorm JSON', 'loudnorm JSON 없음'],
  ['the audio encoding job was aborted', '음성 인코딩 작업이 중단됐다'],
  ['the encoder is already closed', '인코더가 이미 닫혔다'],
  ['failed to send a frame: {0*}: {1*}', '프레임 전달 실패: {0}: {1}'],
  // vengine-error/src/lib.rs
  ['JSON error: {0*}', 'JSON 오류: {0}'],
  ['I/O error: {0*}', '입출력 오류: {0}'],
  ['invalid time: {0*}', '시각 표기 오류: {0}'],
  ['validation failed: {0*}', '검증 실패: {0}'],
  ['audio error: {0*}', '오디오 오류: {0}'],
  ['ffmpeg failed: {0*}', 'ffmpeg 실패: {0}'],
  ['timeline error: {0*}', '시간표 오류: {0}'],
  ['scene error: {0*}', '장면 오류: {0}'],
  ['theme error: {0*}', '테마 오류: {0}'],
  ['WAV error: {0*}', 'WAV 오류: {0}'],
  // vengine-image/src/lib.rs
  ['{0*}: cannot read the image (PNG or JPEG only): {1*}', '{0}: 그림을 읽을 수 없다(PNG·JPEG만): {1}'],
  ['{0*}: the image size is 0', '{0}: 그림 크기가 0이다'],
  ['failed to store the image cache ({0*}): {1*}', '그림 캐시 저장 실패 ({0}): {1}'],
  ['{0*}: pixel conversion failed', '{0}: 픽셀 변환 실패'],
  ['file (the image path) is empty', 'file(그림 파일 경로)이 비어 있습니다'],
  ['dim {0*} must be between 0 and 1', 'dim {0}는 0–1 범위여야 합니다'],
  [
    'follow_camera needs at least one camera key and cannot be combined with cuts',
    'follow_camera를 쓰려면 camera 키가 하나 이상 필요하며 cuts는 함께 쓸 수 없습니다',
  ],
  ['focus_region and cuts cannot be used together', 'focus_region과 cuts는 함께 쓸 수 없습니다'],
  ['image scene [{0}]', 'image 장면 [{0}]'],
  ['{0*}: rights (the basis for use) is required', '{0}: rights(사용 근거)가 필요하다'],
  // vengine-image/src/spotlight.rs
  [
    'the ellipse of focus_region must lie within photo coordinates 0–1, with positive w and h',
    'focus_region의 타원은 사진 좌표 0–1 안에 있어야 하며 w와 h가 양수여야 합니다',
  ],
  [
    'focus_region.points needs at least three points in photo coordinates 0–1',
    'focus_region.points에는 사진 좌표 0–1의 점이 세 개 이상 있어야 합니다',
  ],
  ['focus_region.dim must be between 0 and 1', 'focus_region.dim은 0–1이어야 합니다'],
  ['focus_region.until must be later than at', 'focus_region.until은 at보다 늦어야 합니다'],
  // vengine-narration/src/breath.rs
  ['there is loud sound at a cut point. Protect that frame', '절단점에 큰 소리가 있습니다. 해당 프레임을 보호하세요'],
  ['a 24 kHz mono PCM16 WAV is required', '24 kHz 모노 PCM16 WAV가 필요합니다'],
  ['no recording folder', '녹음 폴더가 없습니다'],
  ['a continuous split record of the whole recording is required', '전체 녹음의 연속된 분할 기록이 필요합니다'],
  ['check the word records', '단어 기록을 확인하세요'],
  ['the recording and the split record have different lengths', '녹음과 분할 기록의 길이가 다릅니다'],
  ['no output folder', '출력 폴더가 없습니다'],
  // vengine-narration/src/currency.rs
  ['subtitles', '자막'],
  ['narration', '내레이션'],
  [
    '{0*}: check that the KRW conversion of {1*} appears in the same or the next sentence',
    '{0}에서 {1}의 원화 환산액을 같은 문장이나 다음 문장에 표시했는지 확인하세요.',
  ],
  // vengine-narration/src/currency/convert.rs
  ['the KRW conversion is out of range', '원화 환산 범위를 벗어났습니다.'],
  ['failed to look up the exchange rate {0*}: {1*}', '환율 조회 실패 {0}: {1}'],
  ['give fx_date as YYYY-MM-DD', 'fx_date는 YYYY-MM-DD로 지정하세요.'],
  ['invalid fx_rates format', 'fx_rates 형식 오류'],
  ['invalid exchange rate response', '환율 응답 형식 오류'],
  ['check the exchange rate response for {0*}', '{0} 환율 응답을 확인하세요.'],
  ['{0*}: position of {1*} not found', '{0}에서 {1}의 위치를 찾지 못했습니다.'],
  ['the script changed during the lookup. Run it again', '조회 중 대본이 변경되었습니다. 다시 실행하세요.'],
  // vengine-narration/src/narration.rs
  ['HOME is not set, so ~ paths cannot be resolved', 'HOME이 설정돼 있지 않아 ~ 경로를 풀 수 없다'],
  ['the default model path has no file name', '기본 모델 경로에 파일 이름이 없다'],
  ['could not be started', '실행 실패'],
  [
    'a conversation episode (speakers: {0*}) is synthesized and split per speaker. Pass --speaker <id>',
    '대화형 회차(speakers: {0})는 화자마다 따로 합성하고 자른다. --speaker <id>를 준다',
  ],
  ['--speaker {0*}: this episode has no speakers', '--speaker {0}: 이 회차에는 speakers가 없다'],
  ['unknown speaker: {0*} (available: {1*})', '없는 화자: {0}(있는 화자: {1})'],
  ['speaker {0*} has no sentences', '화자 {0}의 문장이 없다'],
  ['the episode has no sentences', 'episode에 문장이 없다'],
  ['whisper model not found: {0*}', 'whisper 모델이 없다: {0}'],
  ['whisper found no words', 'whisper가 단어를 찾지 못했다'],
  ['unknown sentence id: {0*}', '없는 문장 id: {0}'],
  ['sentence WAV not found: {0*}', '문장 WAV가 없다: {0}'],
  ['the received WAV is all silence', '받은 WAV가 전부 무음이다'],
  [
    'this profile synthesizes everything again instead of replacing single sentences',
    '이 프로필은 문장별 교체 없이 전체를 다시 합성합니다',
  ],
  [
    "{0*} is the episode's WAV folder. Write placeholder WAVs to another folder (--out, default draft/audio)",
    '{0}는 회차 WAV 폴더다. 임시 WAV는 다른 폴더(--out, 기본 draft/audio)에 쓴다',
  ],
  // vengine-narration/src/rhythm.rs
  ['{0*} no speech detected', '{0} 발화 미검출'],
  ['{0*} pause inside the sentence {1*}ms', '{0} 문장 안 쉼 {1}ms'],
  ['{0*} pause {1*}ms ({2*}ms added)', '{0} 쉼 {1}ms (추가 {2}ms)'],
  ['{0*} pitch {1*}→{2*}Hz', '{0} 음높이 {1}→{2}Hz'],
  ['{0*} loudness difference {1*}dB', '{0} 음량 차이 {1}dB'],
  ['{0*} rate {1*} characters/s (nearby {2*})', '{0} 속도 {1}자/초 (주변 {2})'],
  // vengine-narration/src/voice.rs
  ['narration speaker consistency', '내레이션 화자 일관성'],
  ['voice of re-recorded sentences', '다시 녹음한 문장의 목소리'],
  ['voice per sentence', '문장별 목소리'],
  ['{0*}: could not run the check: {1*}', '{0} 실행 오류: {1}'],
  ['no split.json', 'split.json 없음'],
  [
    '{0*}: the sentences do not sound like one person: {1*}. Do not synthesize only those sentences. Synthesize the whole script again in one go and start over from `vengine narration split`',
    '{0}가 한 사람으로 이어지지 않는다: {1}. 그 문장만 따로 합성하지 말고 대본 전체를 한 번에 다시 합성해 `vengine narration split`부터 다시 한다',
  ],
  [
    '{0*}: differs from the main recording: {1*}. The voice color changes on each run, so inserting separately synthesized sentences causes this. Synthesize the whole script again in one go, split it with `vengine narration split` and check again',
    '{0}가 본 녹음과 다르다: {1}. 문장을 따로 합성해 끼워 넣으면 실행마다 음색이 달라진다. 대본 전체를 한 번에 다시 합성하고 `vengine narration split`으로 나눈 뒤 다시 검사한다',
  ],
  ['could not run the take selection: {0*}', '테이크 고르기 실행 오류: {0}'],
  // vengine-overlay/src/layer.rs
  [
    'follow_camera is a scene overlay used together with a photo camera',
    'follow_camera는 사진 카메라와 함께 쓰는 장면 오버레이입니다',
  ],
  // vengine-overlay/src/lib.rs
  [
    'follow_camera can only be used in overlays of image scenes',
    'follow_camera는 image 장면의 overlays에서만 쓸 수 있습니다',
  ],
  // vengine-overlay/src/prep.rs
  ['file image not found: {0*}', 'file 그림이 없다: {0}'],
  ['keys[{0}]: the scene ends at {1*}s, before this key ({2*}s)', 'keys[{0}]: 장면 끝({1}초) 뒤의 키({2}초)'],
  [
    'keys[{0}]: at ({1*}s) is earlier than the previous key ({2*}s) (list keys in time order)',
    'keys[{0}]: at({1}초)이 앞 키({2}초)보다 이릅니다(키는 시각 순서로)',
  ],
  // vengine-overlay/src/receipt.rs
  ['title is empty', 'title이 비어 있습니다'],
  ['rows must have 1–{0*} entries (got {1*})', 'rows는 1–{0}개여야 합니다({1}개)'],
  ['rows[{0}] needs both label and value', 'rows[{0}]의 label과 value를 모두 적어야 합니다'],
  ['w {0*} must be greater than 0 and at most 1', 'w {0}는 0보다 크고 1 이하여야 합니다'],
  [
    '{0*} text ({1*}px) is wider than the inner width of the paper ({2*}px). Increase w or reduce px or the text length',
    '{0} 글자({1}px)가 종이 안쪽 폭({2}px)을 넘는다. w를 키우거나 px·글자 수를 줄인다',
  ],
  [
    'rows[{0}].at ({1*}s) cannot be earlier than the previous item or the time the receipt appears ({2*}s)',
    'rows[{0}].at({1}초)은 앞 항목이나 영수증이 나오는 시각({2}초)보다 빠를 수 없다',
  ],
  // vengine-overlay/src/search.rs
  ['next.text is empty', 'next.text가 비어 있습니다'],
  [
    'search text "{0}" ({1*}px) is wider than the inner width of the search box ({2*}px). Increase w or reduce px or the text length',
    '검색어 "{0}"({1}px)가 검색창 안쪽 폭({2}px)을 넘는다. w를 키우거나 px·글자 수를 줄인다',
  ],
  [
    'next.at ({0*}s) must come after the previous search text is fully typed ({1*}s)',
    'next.at({0}초)은 앞 검색어를 다 친 시각({1}초) 뒤여야 한다',
  ],
  // vengine-overlay/src/spec.rs
  ['follow_camera must be a boolean', 'follow_camera는 불리언이어야 합니다'],
  ['an item must be an object', '항목은 객체여야 합니다'],
  ['type is missing (one of {0*})', 'type이 없습니다({0} 중 하나)'],
  ['{0*} {1*} must be one of {2*}', '{0} {1}는 {2} 중 하나여야 합니다'],
  [
    'keys[{0}].ease {1*} must be one of inout, linear, in, out, bounce',
    'keys[{0}].ease {1}는 inout·linear·in·out·bounce 중 하나여야 합니다',
  ],
  ['keys[{0}].aspect {1*} must be 16:9 or 9:16', 'keys[{0}].aspect {1}는 16:9·9:16 중 하나여야 합니다'],
  ['style {0*} must be ease or roll', 'style {0}는 ease·roll 중 하나여야 합니다'],
  ['unknown type "{0}" (one of {1*})', '알 수 없는 type "{0}" ({1} 중 하나)'],
  [
    'cps {0*} must be greater than 0 and at most 100 (characters per second)',
    'cps {0}는 0보다 크고 100 이하여야 합니다(초당 글자 수)',
  ],
  [
    '{0*} {1*} must be at least {2*} (minimum font size at 1080p)',
    '{0} {1}는 {2} 이상이어야 합니다(1080p 최소 글자 크기)',
  ],
  ['name is empty', 'name이 비어 있습니다'],
  [
    'em {0*} is not in title (write a phrase exactly as it appears in title)',
    'em {0}이 title에 없습니다(title 안의 구절을 그대로 적는다)',
  ],
  ['lines is empty', 'lines가 비어 있습니다'],
  ['file (the image path) is required', 'file(그림 파일 경로)이 필요합니다'],
  ['rights (the basis for use) is required', 'rights(사용 근거)가 필요합니다'],
  ['w ({0*}) and h ({1*}) must be greater than 0', 'w({0}), h({1})는 0보다 커야 합니다'],
  ['decimals {0*} must be 0–4', 'decimals {0}는 0–4여야 합니다'],
  ['dur {0*} must be {1*}', 'dur {0}는 {1}이어야 합니다'],
  ['greater than 0', '0보다 커야'],
  ['at least 0', '0 이상'],
  ['until ({0*}) must be later than at ({1*})', 'until({0})은 at({1})보다 늦어야 합니다'],
  ['keys[{0}].{1*} must be a finite number', 'keys[{0}].{1}는 유한한 숫자여야 합니다'],
  ['keys[{0}].{1*} {2*} must be greater than 0', 'keys[{0}].{1} {2}는 0보다 커야 합니다'],
  ['keys[{0}].rotate {1*} must be between -{2*} and {3*} degrees', 'keys[{0}].rotate {1}는 -{2}~{2}도여야 합니다'],
  ['keys[{0}].opacity {1*} must be between 0 and 1', 'keys[{0}].opacity {1}는 0~1이어야 합니다'],
  ['keys[{0}].dur {1*} must be greater than 0 and at most {2*}', 'keys[{0}].dur {1}는 0보다 크고 {2} 이하여야 합니다'],
  [
    'keys[{0}]: at {1*} is earlier than the previous key (list keys in time order)',
    'keys[{0}]: at {1}이 앞 키보다 이릅니다(키는 시각 순서로)',
  ],
  [
    'keys[{0}]: the image box (x {1*}, y {2*}, w {3*}, h {4*}) is completely off the screen',
    'keys[{0}]: 그림 상자(x {1}, y {2}, w {3}, h {4})가 화면 밖으로 완전히 나갑니다',
  ],
  ['overlays must be an array', 'overlays는 배열이어야 합니다'],
  // vengine-overlay/src/wrap.rs
  ['top-level overlays[{0}]', '최상위 overlays[{0}]'],
  // vengine-render/src/check.rs
  ['note: {0*}', '참고: {0}'],
  [', length {0*}s', ', 길이 {0}초'],
  ['check passed: {0*} sentences, {1*} scenes{2*} (checked: {3*})', '검사 통과: 문장 {0}개, 장면 {1}개{2} (검사: {3})'],
  [
    'there is no background music (audio.bgm). Add it unless this is intended',
    '배경음악(audio.bgm)이 없습니다. 의도한 구성이 아니면 추가하세요.',
  ],
  [
    'no sentence WAVs in {0*}, so the time and word reference checks were skipped. Before the narration exists, make placeholder WAVs with `vengine narration draft` and pass them with --audio',
    '{0}에 문장 WAV가 없어 시각·단어 참조 검사를 건너뛰었다. 내레이션 전이면 `vengine narration draft`로 임시 WAV를 만들어 --audio로 준다',
  ],
  ['{0*} is missing sentence WAVs: {1*}', '{0}에 문장 WAV가 없다: {1}'],
  [
    'skipped the --deep scene preparation because of errors in earlier stages',
    '앞 단계 오류가 있어 --deep 장면 준비는 건너뛰었다',
  ],
  ['exit code {0*}', '종료 코드 {0}'],
  // vengine-render/src/credits.rs
  ['credit_inline must be true or false', 'credit_inline에는 true 또는 false를 지정하세요.'],
  ['write the source to publish in credit_detail', 'credit_detail에 공개할 출처를 적으세요.'],
  ['credit_inline and credit_detail need credit', 'credit_inline 또는 credit_detail을 쓰려면 credit이 필요합니다.'],
  [
    'shorten the ending credit and put the details in credit_detail: {0*}',
    '엔딩 credit을 줄이고 상세 내용은 credit_detail에 적으세요: {0}',
  ],
  // vengine-render/src/registry.rs
  ['unknown scene kind: {0*} (available: {1*})', '알 수 없는 장면 종류: {0} (가능: {1})'],
  ['scene {0*}({1*}) overlays[{2}]', '장면 {0}({1}) overlays[{2}]'],
  [
    'built without the C++ module (rebuild vengine-cli with the default feature footage on)',
    'C++ 모듈 없이 빌드됨(vengine-cli를 기본 기능 footage를 켜고 다시 빌드)',
  ],
  ['footage scene: {0*}', 'footage 장면: {0}'],
  // vengine-render/src/render.rs
  ['wrote {0*} stills: {1*}', '스틸 {0}장을 썼다: {1}'],
  ['the episode or audio input changed during the render', '렌더 도중 회차 또는 음성 입력이 바뀌었습니다.'],
  // vengine-render/src/render/cache.rs
  ['external tiles and 3D scenes do not use the cache', '외부 타일과 3D 장면은 캐시를 사용하지 않는다'],
  ['cannot open the scene cache ({0*}): {1*}', '장면 캐시를 열 수 없다 ({0}): {1}'],
  ['the frame log is too large', '프레임 로그가 너무 크다'],
  [
    'unsupported VENGINE_SEGMENT_CACHE value {0*}, turning the segment cache off',
    '지원하지 않는 VENGINE_SEGMENT_CACHE 값 {0}, 구간 캐시를 끈다',
  ],
  ['segment size limit exceeded', '구간 크기 제한 초과'],
  ['failed to store the segment cache ({0*}): {1*}', '구간 캐시 저장 실패 ({0}): {1}'],
  ['the AAC track size is out of the allowed range', 'AAC 트랙 크기가 허용 범위를 벗어났다'],
  ['failed to store the cache ({0*}): {1*}', '캐시 저장 실패 ({0}): {1}'],
  // vengine-text/src/lib.rs
  ['cannot read font file {0*}: {1*}', '글꼴 파일을 읽을 수 없음 {0}: {1}'],
  ['warning: skipping missing font file: {0*}', '경고: 글꼴 파일이 없어 건너뜀: {0}'],
  [
    'warning: Pretendard not found, using AppleSDGothicNeo instead',
    '경고: Pretendard를 찾지 못해 AppleSDGothicNeo로 대체함',
  ],
  [
    'keeps the calling convention of the public draw function that existing scene crates use',
    '기존 장면 크레이트가 사용하는 공개 그리기 함수의 호출 규약을 유지한다',
  ],
]
