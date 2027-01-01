import type { Row } from '../lookup.js'

export const map: Row[] = [
  // scenes/vengine-map/src/body.rs
  ['camera[{0}].{1*} is not supported on a globe', '지구본에서는 camera[{0}].{1} 값을 0으로 설정하세요'],
  ['camera[{0}].{1*} must be {2*} to {3*} degrees', 'camera[{0}].{1} 각도를 {2}도에서 {3}도 사이로 입력하세요'],
  [
    'camera[{0}].ease needs a boolean or linear, cubic_in_out, ease_out_back, ease_in_cubic',
    'camera[{0}].ease는 true, false, linear, cubic_in_out, ease_out_back, ease_in_cubic 중에서 선택하세요',
  ],
  ['{0*}.{1*} {2*} must be one of {3*}', '{0}.{1} {2}는 {3} 가운데 하나여야 합니다'],
  ['{0*}.curve {1*} must be between -1 and 1 (0 = straight)', '{0}.curve {1}는 -1 이상 1 이하여야 합니다(0 = 직선)'],
  ['{0*}.width {1*} must be greater than 0 and at most 40', '{0}.width {1}는 0보다 크고 40 이하여야 합니다'],
  ['{0*}.color is not #RRGGBB: {1*}', '{0}.color가 #RRGGBB가 아닙니다: {1}'],
  ['labels[{0}].territory needs iso, the border code', 'labels[{0}].territory에 경계 코드 iso가 필요합니다'],
  [
    'a historical territory needs a data.countries border file for its period and a credit that names the territory_period',
    '역사 영토에는 시대별 data.countries 경계 파일과 territory_period를 밝힌 credit이 필요합니다',
  ],
  [
    'camera[{0}].zoom {1*}: the zoom of a globe (projection: globe) must be {2*}–{3*} (1 = the whole Earth)',
    'camera[{0}].zoom {1}: 지구본(projection: globe)의 zoom은 {2}–{3} 범위여야 합니다(1 = 지구 전체)',
  ],
  ['globe_center {0*} must be [x, y] (each 0–1)', 'globe_center {0}는 [x, y](각각 0–1)여야 합니다'],
  ['relief {0*} must be true or false', 'relief {0}는 true 또는 false여야 합니다'],
  ['relief_strength {0*} must be between 0 and 1', 'relief_strength {0}는 0 이상 1 이하여야 합니다'],
  ['imagery.source {0*} must be one of {1*}', 'imagery.source {0}는 {1} 가운데 하나여야 합니다'],
  ['imagery is only for flat maps (projection: mercator)', 'imagery는 평면 지도(projection: mercator)에서만 씁니다'],
  [
    'imagery: from_zoom {0*} must be greater than 0 and at most full_zoom {1*}',
    'imagery: from_zoom {0}은 0보다 크고 full_zoom {1} 이하여야 합니다',
  ],
  [
    'imagery {0*}: tiles start at z{1*}, so from_zoom {2*} must be greater than {3*}',
    'imagery {0}: 타일이 z{1}부터 있어 from_zoom {2}은 {3}보다 커야 합니다',
  ],
  [
    'imagery {0*}: the scene credit must include the attribution ({1*}). Example: "{2}"',
    'imagery {0}: 장면 credit에 출처 표기({1})가 있어야 합니다. 예: "{2}"',
  ],
  ['{0*}.points must have 2 or more points', '{0}.points는 2개 이상이어야 합니다'],
  ['{0*}.travel.dur must be greater than 0', '{0}.travel.dur는 0보다 커야 합니다'],
  ['no movement expression was found in {0*}.travel.cue.', '{0}.travel.cue에서 이동 표현을 찾지 못했습니다.'],
  [
    '{0*}: a travel icon needs arrow=true and travel.at=from, without image or dur.',
    '{0}: 이동 아이콘은 arrow=true, travel.at=from이며 image와 dur를 생략합니다.',
  ],
  [
    '{0*}: check the coordinates of the start and destination of the route.',
    '{0}: 이동 경로의 출발지와 도착지 좌표를 확인하세요.',
  ],
  ['{0*}.travel.icon needs a cue.', '{0}.travel.icon에는 cue가 필요합니다.'],
  ['{0*}.travel: image needs rights (the basis for use)', '{0}.travel: image에는 rights(사용 근거)가 필요합니다'],
  ['{0*}.travel.size {1*} must be between 16 and 200', '{0}.travel.size {1}는 16 이상 200 이하여야 합니다'],
  ['{0*}.size {1*} must be between 24 and 240', '{0}.size {1}는 24 이상 240 이하여야 합니다'],
  ['{0*}.cross.dur must be greater than 0', '{0}.cross.dur는 0보다 커야 합니다'],
  ['{0*}.cross.color must be #RRGGBB', '{0}.cross.color는 #RRGGBB여야 합니다'],
  ['{0*}.ring is not #RRGGBB: {1*}', '{0}.ring이 #RRGGBB가 아닙니다: {1}'],
  ['{0*}.id {1*} is a duplicate', '{0}.id {1}가 겹칩니다'],
  [
    '{0*}.{1*}: marker id {2*} is not in markers (an id or [lon, lat])',
    '{0}.{1}: 마커 id {2}가 markers에 없습니다(id 또는 [lon, lat])',
  ],
  ['{0*}.dur {1*} must be greater than 0', '{0}.dur {1}는 0보다 커야 합니다'],
  ['title is empty.', 'title이 비어 있습니다.'],
  ['image needs rights, the basis for use.', 'image에는 사용 근거 rights가 필요합니다.'],
  ['check the longitude, latitude and offset_y (-1000 to 1000).', '경위도와 offset_y(-1000~1000)를 확인하세요.'],
  [
    'use latitude_scale on a flat map without a satellite imagery layer.',
    'latitude_scale은 위성 사진 층이 없는 평면 지도에서 사용하세요.',
  ],
  [
    'latitude_scale needs color_scale stops at latitudes from -90 to 90 degrees.',
    'latitude_scale에는 위도가 -90~90도인 color_scale 기준점이 필요합니다.',
  ],
  ['leave out highlight when using latitude_scale.', 'latitude_scale을 쓸 때에는 highlight를 생략하세요.'],
  [
    'latitude_scale.equator_label cannot be an empty string.',
    'latitude_scale.equator_label에는 빈 문자열을 쓸 수 없습니다.',
  ],
  ['color_scale needs a highlight with a value.', 'color_scale에는 값이 지정된 highlight가 필요합니다.'],
  [
    'use highlight[{0}].value together with color_scale and leave out color.',
    'highlight[{0}].value는 color_scale과 함께 쓰고 color는 생략하세요.',
  ],
  // scenes/vengine-map/src/countries.rs
  ['country border GeoJSON: {0*}', '나라 경계 GeoJSON: {0}'],
  ['there is no features array', 'features 배열이 없다'],
  ['{0*}: a coordinate is not a number', '{0}: 좌표가 숫자가 아니다'],
  // scenes/vengine-map/src/data.rs
  ['{0*} could not be started: {1*}', '{0} 실행 실패: {1}'],
  ['{0*} failed: {1*}', '{0} 실패: {1}'],
  [
    'Map data checksum mismatch. Remove {0*} and fetch the map again.',
    '지도 파일이 원본과 달라요. {0}을 삭제한 뒤 지도를 다시 받으세요.',
  ],
  [
    'Shading raster exceeds the supported dimensions or pixel limit.',
    '지도 음영 이미지가 너무 커요. 더 작은 이미지를 선택하세요.',
  ],
  ['expected 8-bit grayscale', '8비트 회색조 이미지를 선택하세요.'],
  ['invalid sentence id', '문장 이름에 영문자, 숫자, 마침표, 붙임표, 밑줄만 사용하세요.'],
  ['choose a frame rate between 1 and 120', '초당 프레임 수를 1에서 120 사이로 설정하세요.'],
  ['an episode can contain at most 10000 sentences', '한 편에 들어가는 문장을 10,000개 이하로 줄이세요.'],
  ['Episode files must be 8 MiB or smaller.', '에피소드 파일 크기를 8 MiB 이하로 줄이세요.'],
  ['curl could not be started: {0*}', 'curl 실행 실패: {0}'],
  [
    "{0*} tiles need an API key. Put it in {1*} or save it in the keychain: {2*}. `security add-generic-password -U -s {3*} -a api -w '<key>'`",
    "{0} 타일에는 API 키가 필요하다. {1}에 넣거나 키체인에 저장한다: {2}. `security add-generic-password -U -s {3} -a api -w '<키>'`",
  ],
  ['check the format of the API key for {0*}', '{0} 인증키 형식을 확인하세요'],
  ['{0*}: curl could not be started: {1*}', '{0} curl 실행 실패: {1}'],
  ["could not open curl's standard input", 'curl의 표준 입력을 열지 못했다'],
  [
    'request for {0*} tile {1*} failed ({2*}). Check the API key and the network',
    '{0} 타일 {1} 요청 실패({2}). 인증키와 네트워크를 확인하세요',
  ],
  [
    '{0*} tiles are not saved; they are downloaded into memory only while the scene is prepared.',
    '{0} 타일은 저장하지 않고 장면 준비 시 메모리로만 받습니다.',
  ],
  ['tiles that need an API key cannot be saved to disk', '인증키가 필요한 타일은 디스크에 저장할 수 없습니다'],
  ['{0*}/{1*} tiles downloaded', '{0}/{1} 타일 받음'],
  ['trying again for the {0*} that failed', '못 받은 {0}개를 다시 받는다'],
  // scenes/vengine-map/src/draw.rs
  [
    'the default modern borders cannot be used for a historical territory',
    '역사 영토에 현대 기본 국경을 사용할 수 없습니다',
  ],
  [
    'map scene: the times of the camera keys go backwards ({0*}s then {1*}s)',
    'map 장면: camera 키의 시각이 거꾸로다({0}초 다음 {1}초)',
  ],
  ['map scene({0*})', 'map 장면({0})'],
  [
    '{0*}: until({1*}) of highlight {2*} must be later than at({3*})',
    '{0}: highlight {2}의 until({1})이 at({3})보다 늦어야 한다',
  ],
  ['map scene: the highlight color is not #RRGGBB: {0*}', 'map 장면: 강조색이 #RRGGBB가 아니다: {0}'],
  ['map scene: country code {0*} (ADM0_A3) not found', 'map 장면: 나라 코드 {0}(ADM0_A3)를 찾을 수 없다'],
  ['map scene: label country code {0*} not found', 'map 장면: 라벨 나라 코드 {0}를 찾을 수 없다'],
  ["map scene: label '{0}' needs iso or lon and lat", "map 장면: 라벨 '{0}'에 iso 또는 lon·lat이 필요하다"],
  ['no text engine', '글자 엔진이 없다'],
  ['{0*}: {1*} is not #RRGGBB: {2*}', '{0}: {1}이 #RRGGBB가 아니다: {2}'],
  ['{0*}: until of {1*} must be later than at', '{0}: {1}의 until이 at보다 늦어야 한다'],
  ['map scene: route points must have 2 or more points', 'map 장면: route points는 2개 이상이어야 한다'],
  ['{0*}: {1*}.travel: could not make the marker', '{0}: {1}.travel: 표식을 만들지 못했습니다'],
  [
    '{0*}: the movement of {1*} must be shown for at least 0.5 seconds within the scene.',
    '{0}: {1} 이동은 장면 안에서 0.5초 이상 표시해야 합니다.',
  ],
  ['{0*}: {1*}: image needs rights (the basis for use)', '{0}: {1}: image에는 rights(사용 근거)가 필요하다'],
  [
    '{0*}: {1*}.cross must be drawn while the badge is shown',
    '{0}: {1}.cross는 배지가 표시되는 구간 안에서 그려야 한다',
  ],
  ['{0*}: {1*}: marker id {2*} is not in markers', '{0}: {1}: 마커 id {2}가 markers에 없다'],
  // scenes/vengine-map/src/extras.rs
  [
    'color_scale needs a title and 2 to 9 color stops with increasing values.',
    'color_scale에는 제목과 값이 증가하는 색 기준점 2~9개가 필요합니다.',
  ],
  ['cannot read the color {0*} of color_scale.', 'color_scale의 색 {0}을 읽을 수 없습니다.'],
  ['{0*}.until must be later than at.', '{0}.until은 at보다 늦어야 합니다.'],
  [
    'needs a longitude and latitude, a positive radius_km less than half the circumference, and a positive dur.',
    '경위도, 반구 둘레 미만의 양수 radius_km와 양수 dur이 필요합니다.',
  ],
  [
    'check the longitude, latitude, factor (1.01–20), size (0.12–0.7), dur (positive) and center ([x, y], each 0–1) of inset.',
    'inset의 경위도, factor(1.01~20), size(0.12~0.7), dur(양수), center([x, y], 각각 0~1)를 확인하세요.',
  ],
  ['inset can use only one of image and clip.', 'inset에는 image와 clip 중 하나만 쓸 수 있습니다.'],
  [
    'image or clip of inset needs rights, the basis for use.',
    'inset의 image 또는 clip에는 사용 근거 rights가 필요합니다.',
  ],
  ['use a map zoom inset with the mercator projection.', '지도 확대 inset은 mercator 투영에서 사용하세요.'],
  ['inset.clip needs the footage feature.', 'inset.clip에는 footage 기능이 필요합니다.'],
  // scenes/vengine-map/src/imagery.rs
  [
    'get an open API key from VWorld (https://www.vworld.kr)',
    '브이월드(https://www.vworld.kr) 오픈API 인증키를 발급받는다',
  ],
  ['worldwide', '전 세계'],
  ['United States', '미국'],
  ['South Korea', '대한민국'],
  ['{0*} tiles cannot be saved to files', '{0} 타일은 파일로 저장할 수 없습니다'],
  ['unknown imagery.source {0*}', 'imagery.source {0}를 모른다'],
  ['map scene: {0*}', 'map 장면: {0}'],
  ['empty image', '빈 이미지'],
  ['cannot make a pixmap', '픽스맵을 만들 수 없다'],
  ['request for {0*} tile {1*} was interrupted', '{0} 타일 {1} 요청 중단'],
  ['could not decode {0*} tile {1*}', '{0} 타일 {1} 디코딩 실패'],
  ['cannot read satellite imagery tile {0*}: {1*}', '위성 사진 타일을 읽을 수 없다 {0}: {1}'],
  [
    '{0*} satellite imagery tiles are missing (e.g. {1*}). Run `vengine data imagery <episode.json>` first',
    '위성 사진 타일 {0}개가 없다(예: {1}). 먼저 `vengine data imagery <episode.json>`을 실행하라',
  ],
  // scenes/vengine-map/src/lib.rs
  [
    'HOME is not set, so ~/.cache/video-engine cannot be found',
    'HOME이 설정되지 않아 ~/.cache/video-engine을 찾을 수 없다',
  ],
  // scenes/vengine-map/src/marks.rs
  ['image not found: {0*}', 'image 그림이 없다: {0}'],
  ['the badge size is invalid', '배지 크기가 잘못됐다'],
  // scenes/vengine-map/src/overview.rs
  [
    'Show the surrounding terrain widely before a close map. With a single fixed key, turn on overview.',
    '근접 지도 전에 주변 지형을 넓게 보여 주세요. 고정 키 하나라면 overview를 켜세요.',
  ],
  [
    'Leave time to read the wide map and the position after the zoom, and slow the zoom down.',
    '광역 지도와 확대 후의 위치를 읽을 시간을 확보하고 확대 속도를 낮추세요.',
  ],
  [
    'The territory of {0*} disappears in the middle of the zoomed scene. Remove highlight.until to keep it until the scene ends.',
    '{0} 영토가 확대 장면 도중 사라집니다. 장면 끝까지 유지하려면 highlight.until을 제거하세요.',
  ],
  [
    'The label and territory of {0*}({1*}) are shown together for less than 0.8 seconds.',
    '{0}({1})의 라벨과 영토가 함께 보이는 시간이 0.8초 미만입니다.',
  ],
  // scenes/vengine-map/src/plates.rs
  ['the map camera zoom must be greater than 0', '지도 카메라 줌은 0보다 커야 한다'],
  [
    'cannot make the map plate ({0*}x{1*}): reduce the camera movement',
    '지도 판을 만들 수 없다({0}x{1}): 카메라 이동을 줄여라',
  ],
  ['map plate: zoom {0*}, {1*}x{2*} × {3*}', '지도 판: 줌 {0}, {1}x{2} × {3}장'],
  ['a map plate thread stopped', '지도 판 스레드가 멈췄다'],
  // scenes/vengine-map/src/prepared.rs
  ['map scene: at least one camera key is required', 'map 장면: camera 키가 하나 이상 있어야 한다'],
  ['map scene: the zoom of camera {0*} must be greater than 0', 'map 장면: camera {0}의 zoom은 0보다 커야 한다'],
  [
    'Note: the globe\'s terrain shading raster is missing, so it is drawn without shading: {0*}. Get it with `vengine data fetch` to see the terrain (to turn it off, use "relief": false)',
    '알림: 지구본 지형 음영 래스터가 없어 음영 없이 그린다: {0}. `vengine data fetch`로 받으면 지형이 보인다(끄려면 "relief": false)',
  ],
  [
    "Note: the globe's terrain shading could not be used, so it is drawn without shading: {0*}",
    '알림: 지구본 지형 음영을 쓰지 못해 음영 없이 그린다: {0}',
  ],
  [
    'map data is missing: {0*}. Run `vengine data fetch` first',
    '지도 데이터가 없다: {0}. 먼저 `vengine data fetch`를 실행하라',
  ],
  // scenes/vengine-map/src/shade.rs
  ['shading raster {0*}: {1*}', '음영 래스터 {0}: {1}'],
  ['not an 8-bit grayscale single-channel raster', '8비트 회색조 한 채널 래스터가 아니다'],
  ['failed to save the terrain cache ({0*}): {1*}', '지형 캐시 저장 실패 ({0}): {1}'],
  // scenes/vengine-panels/src/lib.rs
  ['there is no panels array', 'panels 배열이 없습니다'],
  ['panels[{0}] must be an object', 'panels[{0}]는 객체여야 합니다'],
  ['panels[{0}].kind is missing', 'panels[{0}].kind가 없습니다'],
  ['panels[{0}].label must be a string', 'panels[{0}].label은 문자열이어야 합니다'],
  ['layout "{0}" must be one of row|grid', 'layout "{0}"는 row|grid 가운데 하나여야 합니다'],
  ['divider must be true|false', 'divider는 true|false여야 합니다'],
  ['a panels array (2–4 entries) is required', 'panels 배열(2–4개)이 필요합니다'],
  ['panels must have 2–4 entries (now {0*})', 'panels는 2–4개여야 합니다(지금 {0}개)'],
  ['panels[{0}].kind is missing (one of {1*})', 'panels[{0}].kind가 없습니다({1} 가운데 하나)'],
  [
    'panels[{0}].kind "{1}" cannot go in a panel (one of {2*})',
    'panels[{0}].kind "{1}"는 패널에 넣을 수 없습니다({2} 가운데 하나)',
  ],
  [
    '{0*}: {1*} is not allowed inside a panel (set it on the scene)',
    '{0}: {1}는 패널 안에 둘 수 없습니다(장면 단위로 둡니다)',
  ],
  ['{0*}.label must be a string', '{0}.label은 문자열이어야 합니다'],
  ['{0*}: {1*} needs rights (the basis for use)', '{0}: {1}에는 rights(사용 근거)가 필요합니다'],
  ['{0*}: clip_audio.use cannot be turned on in a video panel', '{0}: 영상 패널에서는 clip_audio.use를 켤 수 없습니다'],
  ['panels scene [{0}]', 'panels 장면 [{0}]'],
  ['{0*}: panels must have 2–4 entries (now {1*})', '{0}: panels는 2–4개여야 한다(지금 {1}개)'],
  ['{0*}: panels[{1}].kind {2*} cannot go in a panel', '{0}: panels[{1}].kind {2}는 패널에 넣을 수 없다'],
  [' — at 9:16 with 3–4 cells, layout "grid" gives larger cells', ' — 9:16에서 3–4칸은 layout "grid"가 칸이 더 크다'],
  // scenes/vengine-title/src/title.rs
  ['title scene: {0*}', 'title 장면: {0}'],
  ['quote.text needs the quote', 'quote.text에 인용문이 필요합니다'],
  ['countdown.start must be an integer from 1 to 99', 'countdown.start는 1~99의 정수여야 합니다'],
  ['with calendar_grid, countdown.start must be 1 to 30', 'calendar_grid에서는 countdown.start를 1~30으로 지정합니다'],
  ['balance needs left and right items', 'balance에 left와 right 항목이 필요합니다'],
  ['balance.{0*}.label must be 1 to 24 characters', 'balance.{0}.label은 1~24자여야 합니다'],
  ['balance.{0*}.weight must be a finite number of at least 0', 'balance.{0}.weight는 유한한 0 이상의 수여야 합니다'],
  ['both weights of balance cannot be 0', 'balance의 두 무게를 모두 0으로 지정할 수 없습니다'],
  ['only one of quote, countdown and balance can be set', 'quote, countdown, balance 중 하나만 지정할 수 있습니다'],
  ['card scene: {0*}', 'card 장면: {0}'],
  ['card scene: no room to draw the effect below the heading', 'card 장면: 제목 아래에 효과를 그릴 공간이 없습니다'],
  // scenes/vengine-title/src/title/signed.rs
  ['logo {0*}: {1*}', '로고 {0}: {1}'],
  ['logo size is 0', '로고 크기 0'],
  ['failed to convert the logo pixels', '로고 픽셀 변환 실패'],
  ['theme.signature.logo: logo file not found: {0*}', 'theme.signature.logo: 로고 파일이 없다: {0}'],
]
