import type { Row } from '../lookup.js'

export const cinematic: Row[] = [
  // scenes/vengine-cinematic/src/lib.rs
  ['invalid cinematic settings: {0*}', 'cinematic 설정 오류: {0}'],
  ['camera.altitude must be 30–350m', 'camera.altitude는 30~350m여야 합니다.'],
  ['failed to render the city scene: {0*}', '도시 장면 렌더링 실패: {0}'],
  // scenes/vengine-cinematic/src/worker.rs
  ['check the path of the Blender 5.3 executable (BLENDER). {0*}', 'Blender 5.3 실행 경로(BLENDER)를 확인하세요. {0}'],
  ["failed to connect to Blender's output", 'Blender 출력 연결 실패'],
  ["failed to connect to Blender's input", 'Blender 입력 연결 실패'],
  ['Blender could not finish the frame ({0*})', 'Blender가 프레임을 완료하지 못했습니다 ({0})'],
  ["Blender's output has a different resolution", 'Blender 출력 해상도가 다릅니다.'],
  ['Blender session error', 'Blender 세션 오류'],
  ['no Blender session', 'Blender 세션이 없습니다.'],
  // scenes/vengine-cuts/src/lib.rs
  ['use only one of clip and image', 'clip과 image 중 하나만 씁니다'],
  ['either clip (video) or image (photo) is required', 'clip(영상) 또는 image(사진) 중 하나가 필요합니다'],
  ['the clip or image path is empty', 'clip·image 경로가 비어 있습니다'],
  ['in is only for clip cuts', 'in은 clip 컷에서만 씁니다'],
  ['in {0*} must be at least 0', 'in {0}은 0 이상이어야 합니다'],
  ['focus [{0}, {1*}] must be between 0 and 1', 'focus [{0}, {1}]는 0–1 범위여야 합니다'],
  ['fit "{0}" must be cover or contain', 'fit "{0}"는 cover 또는 contain이어야 합니다'],
  ['zoom[{0}] {1*} must be greater than 0 and at most {2*}', 'zoom[{0}] {1}는 0보다 크고 {2} 이하여야 합니다'],
  ['zoom[{0}] {1*}: must be at least 1.0 with cover', 'zoom[{0}] {1}: cover에서는 1.0 이상이어야 합니다'],
  [
    'rights is empty (when giving a cut its own rights, write the basis for use)',
    'rights가 비어 있습니다(컷의 rights를 주려면 사용 근거를 씁니다)',
  ],
  [
    'cuts is only for footage and image scenes (kind here: {0*})',
    'cuts는 footage·image 장면에서만 씁니다 (현재 kind: {0})',
  ],
  ['cuts must be an array', 'cuts는 배열이어야 합니다'],
  ['invalid format: {0*}', '형식 오류: {0}'],
  ['at {0*} must be later than at {1*} of the previous cut', 'at {0}은 앞 컷의 at {1}보다 늦어야 합니다'],
  ['{0*} scene [{1}]', '{0} 장면 [{1}]'],
  [
    'footage cut: built without the C++ module (rebuild vengine-cli with the default feature footage on)',
    'footage 컷: C++ 모듈 없이 빌드됨(vengine-cli를 기본 기능 footage를 켜고 다시 빌드)',
  ],
  ['length {0*}s', '길이 {0}초'],
  [
    '{0*}: cuts[{1}]: at {2*} ({3*}s) is outside the scene span ({4*}–{5*}s)',
    '{0}: cuts[{1}]: at {2}({3}초)이 장면 구간({4}–{5}초) 밖입니다',
  ],
  [
    '{0*}: cuts[{1}]: at {2*} ({3*}s) must be later than at {4*} ({5*}s) of the previous cut',
    '{0}: cuts[{1}]: at {2}({3}초)은 앞 컷의 at {4}({5}초)보다 늦어야 합니다',
  ],
  [
    '{0*}: cuts[{1}]: clip {2*} is too short ({3*}). in {4*} + section {5*}s = a length of {6*}s is needed',
    '{0}: cuts[{1}]: 클립 {2}이 짧습니다({3}). in {4} + 구간 {5}초 = {6}초 길이가 필요합니다',
  ],
  ["the scene's own clip/file", '장면 자신의 clip/file'],
  // scenes/vengine-document/src/lib.rs
  ['document scene [{0}]', 'document 장면 [{0}]'],
  ['{0*}: {1*}: until ({2*}s) must be later than at ({3*}s)', '{0}: {1}: until({2}초)은 at({3}초)보다 늦어야 한다'],
  ['{0*}: page size is 0', '{0}: 페이지 크기가 0이다'],
  ['{0*}: file image not found: {1*}', '{0}: file 그림이 없다: {1}'],
  ['{0*}: highlight[{1}]: there is no paper', '{0}: highlight[{1}]: paper가 없습니다'],
  // scenes/vengine-document/src/pages.rs
  ['pages needs an array of pages', 'pages에는 페이지 배열이 필요합니다'],
  ['page_layout must be compare or turn', 'page_layout은 compare 또는 turn이어야 합니다'],
  [
    'compare needs two pages and turn needs two or more',
    'compare에는 두 페이지가, turn에는 두 페이지 이상이 필요합니다',
  ],
  ["pages cannot be used together with the scene's {0*}", 'pages와 장면의 {0}는 함께 쓸 수 없습니다'],
  ['pages[{0}] must be an object', 'pages[{0}]는 객체여야 합니다'],
  ['pages[{0}].{1*} is not supported in this page layout', 'pages[{0}].{1}는 이 페이지 배치에서 지원하지 않습니다'],
  ['pages[{0}].at needs the time to start turning: {1*}', 'pages[{0}].at에 넘기기 시작할 시각이 필요합니다: {1}'],
  ['pages[{0}] does not use at or dur', 'pages[{0}]에는 at·dur를 쓰지 않습니다'],
  ['pages[{0}].dur must be a number of seconds greater than 0', 'pages[{0}].dur는 0보다 큰 초 단위 숫자여야 합니다'],
  [
    'pages[{0}].at must come after the previous page turn ends',
    'pages[{0}].at는 앞쪽 페이지 전환이 끝난 뒤여야 합니다',
  ],
  // scenes/vengine-document/src/spec.rs
  [
    '{0*}: x and y must be 0–1, and w and h greater than 0 (page coordinates)',
    '{0}: x·y는 0–1, w·h는 0보다 커야 합니다(페이지 좌표)',
  ],
  [
    '{0*}: the area (x {1*} + w {2*}, y {3*} + h {4*}) goes outside the page (0–1)',
    '{0}: 구역(x {1} + w {2}, y {3} + h {4})이 페이지(0–1) 밖으로 나갑니다',
  ],
  ['invalid body: {0*}', '본문 형식 오류: {0}'],
  [
    'paper.paragraphs: at least one paragraph that is not empty is required',
    'paper.paragraphs: 비어 있지 않은 문단이 하나 이상 있어야 합니다',
  ],
  ['paper: {0*} (paper is {title?, meta?, paragraphs})', 'paper: {0} (paper는 {title?, meta?, paragraphs})'],
  [
    'use only one of file (image page) and paper (paper page)',
    'file(그림 페이지)과 paper(종이 페이지) 중 하나만 씁니다',
  ],
  [
    'there is no page: file (image, rights required) or paper({0*}) is required',
    '페이지가 없습니다: file(그림, rights 필수) 또는 paper({0})가 필요합니다',
  ],
  ['file (image page) needs rights (the basis for use)', 'file(그림 페이지)을 쓰면 rights(사용 근거)가 필요합니다'],
  ['credit must be a string', 'credit은 문자열이어야 합니다'],
  ['focus[{0}].para {1*}: paragraphs are numbered 0–{2*}', 'focus[{0}].para {1}: 문단은 0–{2}번입니다'],
  [
    'focus[{0}].para is only for paper (paper pages). For image pages, use an x, y, w, h area',
    'focus[{0}].para는 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로',
  ],
  ['focus[{0}]: an area needs all of x, y, w, h', 'focus[{0}]: 구역은 x, y, w, h가 모두 필요합니다'],
  [
    'focus[{0}]: give the area as either x, y, w, h or para (paragraph number)',
    'focus[{0}]: 구역은 x·y·w·h 또는 para(문단 번호) 중 하나로 줍니다',
  ],
  ['{0*}.color "{1}" must be #RRGGBB', '{0}.color "{1}"는 #RRGGBB여야 합니다'],
  ['{0*}.dur must be greater than 0', '{0}.dur는 0보다 커야 합니다'],
  [
    '{0*}: use only one target: x, y, w, h (area), para (character range in a paragraph) or text (phrase)',
    '{0}: 대상은 x·y·w·h(구역), para(문단 글자 범위), text(구절) 중 하나만 씁니다',
  ],
  ['{0*}: an area needs all of x, y, w, h', '{0}: 구역은 x, y, w, h가 모두 필요합니다'],
  [
    '{0*}: para and text highlighters are only for paper (paper pages). For image pages, use an x, y, w, h area',
    '{0}: para·text 형광펜은 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로',
  ],
  ['{0*}.para {1*}: paragraphs are numbered 0–{2*}', '{0}.para {1}: 문단은 0–{2}번입니다'],
  [
    '{0*}: must be from_char {1*} < to_char {2*} ≤ paragraph length {3*}',
    '{0}: from_char {1} < to_char {2} ≤ 문단 글자 수 {3}이어야 합니다',
  ],
  ['{0*}.text is empty', '{0}.text가 비어 있습니다'],
  [
    '{0*}.text "{1}" (occurrence {2*}) not found in the paper paragraphs',
    '{0}.text "{1}"({2}번째)를 paper 문단에서 찾지 못했습니다',
  ],
  ['{0*}: from_char and to_char are used together with para', '{0}: from_char·to_char는 para와 함께 씁니다'],
  ['quote[{0}].original (the original text) is empty', 'quote[{0}].original(원문)이 비어 있습니다'],
  ['scroll_blur needs camera keys', 'scroll_blur에는 camera 키가 필요합니다'],
  ['scroll_blur is only supported for single-page documents', 'scroll_blur는 한 페이지 문서에서만 지원합니다'],
  // scenes/vengine-flow/src/lib.rs
  ['flow scene [{0}]', 'flow 장면 [{0}]'],
  ['badge size is 0', '배지 크기가 0이다'],
  ['cannot make the badge circle', '배지 원을 만들 수 없다'],
  ['{0*}: edges: node {1*} not found', '{0}: edges: 노드 {1}를 찾지 못했습니다'],
  // scenes/vengine-flow/src/spec.rs
  ['nodes is empty (at least 1 node)', 'nodes가 비어 있습니다(노드 1개 이상)'],
  ['nodes has {0*} entries. Keep it to {1*} or fewer', 'nodes가 {0}개입니다. {1}개 이하로 둡니다'],
  ['{0*}.id is empty', '{0}.id가 비어 있습니다'],
  ['{0*}: duplicate node id {1*}', '{0}: 노드 id {1}가 겹칩니다'],
  ['{0*}.icon "{1}" must be one of {2*}', '{0}.icon "{1}"는 {2} 가운데 하나여야 합니다'],
  ['{0*}: use only one of icon and image', '{0}: icon과 image 중 하나만 둡니다'],
  ['{0*}.image is empty', '{0}.image가 비어 있습니다'],
  ['{0*}: image needs rights (the basis for use)', '{0}: image에는 rights(사용 근거)가 필요합니다'],
  ['{0*}.{1*} {2*} must be between 0 and 1', '{0}.{1} {2}는 0–1 범위여야 합니다'],
  ['{0*}: give x and y together', '{0}: x·y는 함께 줍니다'],
  [
    'give x and y to every node (manual placement) or to none (automatic placement)',
    'x·y는 모든 노드에 주거나(직접 배치) 모두 뺍니다(자동 배치)',
  ],
  [
    'bidirectional needs two nodes and two arrows in opposite directions',
    'bidirectional에는 노드 두 개와 방향이 서로 반대인 화살표 두 개가 필요합니다',
  ],
  ['{0*}.{1*}: node id {2*} is not in nodes', '{0}.{1}: 노드 id {2}가 nodes에 없습니다'],
  ['{0*}: from and to are the same', '{0}: from과 to가 같습니다'],
  ['{0*}.style "{1}" must be one of solid|dashed', '{0}.style "{1}"는 solid|dashed 가운데 하나여야 합니다'],
  [
    '{0*}: when edges show amounts, every edge needs a positive value and style must be solid',
    '{0}: 양을 표시하는 모든 간선에는 양수 value가 필요하고 style은 solid여야 합니다',
  ],
  ['{0*}.dur {1*} must be greater than 0 and at most 10', '{0}.dur {1}는 0보다 크고 10 이하여야 합니다'],
  ['highlight[{0}]: node id {1*} is not in nodes', 'highlight[{0}]: 노드 id {1}가 nodes에 없습니다'],
  // scenes/vengine-footage/src/lib.rs
  ['frame must be an object with x, y, w and h', 'frame은 x, y, w, h를 담은 객체여야 합니다'],
  [
    'frame must fit within screen ratios 0–1, with w and h greater than 0',
    'frame은 화면 비율 0~1 안에 들어가고 w, h가 0보다 커야 합니다',
  ],
  ['frame cannot be used together with cuts', 'frame은 cuts와 함께 사용할 수 없습니다'],
  [
    'zoom[{0}] {1*}: must be at least 1.0 with cover (a smaller value leaves empty edges)',
    'zoom[{0}] {1}: cover에서는 1.0 이상이어야 합니다(작으면 가장자리가 비어 보인다)',
  ],
  ['the clip path is not UTF-8: {0*}', 'clip 경로가 UTF-8이 아니다: {0}'],
  ['clip file not found: {0*}', 'clip 파일이 없다: {0}'],
  ['footage scene [{0}]', 'footage 장면 [{0}]'],
  ['{0*}: clip file not found: {1*}', '{0}: clip 파일이 없다: {1}'],
  ['{0*}: hash mismatch for the composited clip {1*}', '{0}: 합성 클립 해시 불일치 {1}'],
  [
    'composition_sha256 must be the SHA-256 of the composited clip in 64 lowercase digits',
    'composition_sha256에는 합성 클립의 SHA-256 소문자 64자리를 지정합니다',
  ],
  ['clip (the video path) is empty', 'clip(영상 파일 경로)이 비어 있습니다'],
  ['in ({0*}) must be at least 0 and less than out ({1*})', 'in({0})은 0 이상이고 out({1})보다 작아야 합니다'],
  ['{0*}: cannot extract clip_audio: {1*}', '{0}: clip_audio를 뽑을 수 없다: {1}'],
  ['{0*}: the clip path is not UTF-8: {1*}', '{0}: clip 경로가 UTF-8이 아니다: {1}'],
  ['{0*}: in ({1*}) must be at least 0 and less than out ({2*})', '{0}: in({1})은 0 이상이고 out({2})보다 작아야 한다'],
  ['{0*}: out ({1*}s) is past the clip length ({2*}s): {3*}', '{0}: out({1}초)이 클립 길이({2}초)를 넘는다: {3}'],
  // scenes/vengine-map/src/audit.rs
  [
    "the camera has already moved {0*}% when the scene starts ({1*}s key → {2*}s key, scene start {3*}s). Move the first movement key to the start of the scene's first sentence (`nXX.start`) or later",
    '장면이 시작될 때 카메라가 이미 {0}% 움직였다({1}초 키 → {2}초 키, 장면 시작 {3}초). 이동 첫 키를 장면 첫 문장 시작(`nXX.start`) 이후로 옮긴다',
  ],
  [
    'a flat map is cut off at latitude ±{0*}° ({1*}). Show polar regions with `projection: "globe"`',
    '평면 지도는 위도 ±{0}°에서 잘린다({1}). 극지방은 `projection: "globe"`로 보인다',
  ],
  [
    'zoom {0*} is past the resolution limit of the satellite imagery {1*} (z{2*}, about {3*}), so the photo is blurry. For anything closer, switch to a 3D scene (the building script of video-3d-map)',
    '줌 {0}이 위성 사진 {1}의 해상도 한계(z{2}, 약 {3})를 넘어 사진이 흐리다. 더 가까이는 3D 장면(video-3d-map 건물 스크립트)으로 넘긴다',
  ],
  [
    'zoom {0*} is past the resolution limit of the terrain shading (about {1*}), so the map plate is blurry. For city or building level, switch to `imagery` (satellite imagery) or a 3D scene',
    '줌 {0}이 지형 음영 해상도 한계(약 {1})를 넘어 지도 판이 흐리다. 도시·건물 수준은 `imagery`(위성 사진)나 3D 장면으로 넘긴다',
  ],
  [
    'satellite imagery {0*}: {1*} tiles ({2*} needed) are not in the cache. Get them with `vengine data imagery <episode.json>`',
    '위성 사진 {0} 타일 {1}개(필요 {2}개)가 캐시에 없다. `vengine data imagery <episode.json>`으로 받는다',
  ],
  ['pin', '핀'],
  ["pin '{0}'", "핀 '{0}'"],
  ['badge', '배지'],
  ["badge '{0}'", "배지 '{0}'"],
  ["callout '{0}'", "콜아웃 '{0}'"],
  ["label '{0}'", "라벨 '{0}'"],
  [
    'the moving marker of route {0*} is off the screen or in the subtitle area at {1*}s.',
    '경로 {0}의 이동 표식이 {1}초에 화면 밖이나 자막 영역에 놓입니다.',
  ],
  [
    '{0*} is on the back of the globe at {1*}s and cannot be seen. Turn the camera center toward the marker',
    '{0}이(가) {1}초에 지구본 뒷면에 있어 보이지 않는다. 카메라 중심을 표식 쪽으로 돌린다',
  ],
  [
    '{0*} moves {1*}px on the screen after it appears, not counting zoom (appears at {2*}s → {3*}s). Move `at` to after the last camera key so that it appears once the camera has stopped',
    '{0}이(가) 나타난 뒤 확대·축소를 제외한 화면 이동량이 {1}px이다({2}초 등장 → {3}초). 카메라가 멈춘 뒤 나타나게 `at`을 마지막 카메라 키 이후로 옮긴다',
  ],
  ['when it appears', '나타날 때'],
  ['when it ends', '끝날 때'],
  ['while moving', '이동 중'],
  ['{0*} goes to the back of the globe {1*} ({2*}s)', '{0}이(가) {1}({2}초) 지구본 뒷면으로 넘어간다'],
  [
    '{0*} is off the screen {1*} ({2*}s) at ({3*}, {4*}). Change the camera center or zoom so that the marker is in view',
    '{0}이(가) {1}({2}초) 화면 밖({3}, {4})에 있다. 카메라 중심·줌을 표식이 들어오게 고친다',
  ],
  [
    '{0*} is hidden by the subtitle band {1*} ({2*}s) (y {3*}). Lower the latitude of the camera center to move the marker up',
    '{0}이(가) {1}({2}초) 자막 띠(y {3})에 가린다. 카메라 중심 위도를 내려 표식을 위로 올린다',
  ],
]
