import type { Row } from '../lookup.js'

export const core: Row[] = [
  // vengine-3d/src/cinema.rs
  [
    'check the ranges of cinema samples (1–64), shutter (0–0.25), aperture, focus, shadow and exposure',
    'cinema의 샘플 수(1~64), 셔터(0~0.25), 조리개, 초점, 그림자, 노출 범위를 확인하세요',
  ],
  ['depth of field needs a perspective camera', '피사계 심도에는 원근 카메라가 필요합니다'],
  ['lens or motion blur needs samples of 2 or more', '렌즈 또는 모션 블러에는 samples가 2 이상이어야 합니다'],
  [
    'hdri must be a Radiance HDR file with a 2:1 aspect ratio, at most 8192px',
    'hdri는 가로세로 비율이 2:1인 최대 8192px의 Radiance HDR 파일이어야 합니다',
  ],
  // vengine-3d/src/config.rs
  ['color must be in #RRGGBB format', '색상은 #RRGGBB 형식이어야 합니다'],
  ['{0*} is not supported', '{0}는 지원하지 않습니다'],
  [
    'parts[{0}].{1*} is not supported. Make a GLB with Sculta and set it in file',
    'parts[{0}].{1}는 지원하지 않습니다. Sculta로 GLB를 만들어 file에 지정하세요',
  ],
  ['stages cannot be used with node or rig', 'stages는 node, rig와 함께 쓰지 않습니다'],
  ['stages can have at most 64 entries', 'stages는 최대 64개입니다'],
  ['time in stages must be between 0 and 1', 'stages의 time은 0~1이어야 합니다'],
  [
    'stages[{0}] is at the same time as the previous stage or earlier. Give each stage a later time than the one before',
    'stages[{0}]의 시각이 앞의 단계와 같거나 빠릅니다. 단계마다 앞보다 늦은 시각을 지정하세요',
  ],
  ['give at least one GLB node name in node of stages', 'stages의 node에는 GLB의 노드 이름을 하나 이상 지정하세요'],
  ['file must be a .glb file', 'file에는 .glb 파일을 지정하세요'],
  ['a GLB file needs rights', 'GLB 파일에는 rights가 필요합니다'],
  ['node must be the name of a GLB node', 'node에는 GLB의 노드 이름을 지정하세요'],
  ['opacity must be between 0.05 and 1', 'opacity는 0.05~1입니다'],
  ['position or rotation is out of range', '위치나 회전이 범위를 벗어났습니다'],
  ['metallic and roughness must be between 0 and 1', 'metallic과 roughness는 0~1입니다'],
  ['set only one of camera and camera_path', 'camera와 camera_path 중 하나만 지정하세요'],
  ['parts needs 1 to 128 parts', 'parts에는 부품 1~128개가 필요합니다'],
  [
    "check the range of the camera's zoom, elevation or azimuth",
    'camera의 zoom, elevation 또는 azimuth 범위를 확인하세요',
  ],
  [
    'eye and target must be different positions within ±1000000mm',
    'eye와 target은 ±1000000mm 범위의 서로 다른 위치여야 합니다',
  ],
  [
    'a fixed camera needs either fov_y (1–160 degrees) or ortho_height (0.001–2000000mm)',
    '고정 카메라는 fov_y(1~160도) 또는 ortho_height(0.001~2000000mm) 중 하나가 필요합니다',
  ],
  ['light needs a valid direction', 'light에는 유효한 방향이 필요합니다'],
  // vengine-3d/src/direction.rs
  ['a keyframe needs time', '키프레임에 time이 필요합니다'],
  ['a string time needs a sentence or word time', '문자열 time에는 문장 또는 단어 시각이 필요합니다'],
  ['{0*} is not a sentence of this scene', '{0}은 이 장면의 문장이 아닙니다'],
  ['{0*} is outside the time range of the scene', '{0}이 장면 시간 범위를 벗어났습니다'],
  ['a numeric time must be between 0 and 1', '숫자 time은 0~1이어야 합니다'],
  [
    'assembly needs 2 to 256 keys with amount between 0 and 1, and a part with explode_by',
    'assembly에는 0~1의 amount 키 2~256개와 explode_by 부품이 필요합니다',
  ],
  [
    'explode_by must be within ±1000000mm and used without animation or move_by',
    'explode_by는 ±1000000mm 이내에서 animation, move_by 없이 지정하세요',
  ],
  [
    'camera_path needs 2 to 256 keys in time order with valid eye, target and fov_y (1–160)',
    'camera_path에는 시간순으로 2~256개의 키와 유효한 eye, target, fov_y(1~160)가 필요합니다',
  ],
  ['camera_path.follow part {0*} not found', 'camera_path.follow 부품 {0}를 찾을 수 없습니다'],
  ['camera_path overlaps the vertical axis of the target', 'camera_path가 목표점의 수직축과 겹칩니다'],
  // vengine-3d/src/glb.rs
  ['only GLB files up to 256MiB are supported', 'GLB는 256MiB 이하만 지원합니다'],
  ['the GLB has no embedded buffer', 'GLB의 내장 버퍼가 없습니다'],
  ['only a single embedded GLB buffer is supported', 'GLB 내장 버퍼 하나만 지원합니다'],
  ['GLB buffer range error', 'GLB 버퍼 범위 오류'],
  ['sparse GLB accessors are not supported', 'GLB의 sparse 접근자는 지원하지 않습니다'],
  ['GLB accessor range or format error', 'GLB 접근자 범위 또는 형식 오류'],
  // vengine-3d/src/gpu.rs
  ['the buffer for moving vertices is not ready', '움직이는 정점의 버퍼가 준비되지 않았습니다'],
  ['no wgpu GPU adapter', 'wgpu GPU 어댑터가 없습니다'],
  ['the render size must be between 1 and 4096', '렌더 크기는 1~4096이어야 합니다'],
  ['missing GLB instance', 'GLB 인스턴스 누락'],
  ['the fixed camera has neither fov_y nor ortho_height', '고정 카메라에 fov_y와 ortho_height가 모두 없습니다'],
  ['the 3D render target is not ready', '3D 렌더 대상이 준비되지 않았습니다'],
  ['the number of deformed GLB vertices changed', 'GLB 변형 정점 수가 변경됐습니다'],
  ['a scene can have at most 2048 distinct keyframe times', '장면의 서로 다른 키프레임 시점은 최대 2048개입니다'],
  ['out of the scene coordinate range', '장면 좌표 범위를 벗어났습니다'],
  ['there is no model of a displayable size', '표시할 수 있는 크기의 모델이 없습니다'],
  // vengine-3d/src/lib.rs
  ['the scene is not prepared', '준비하지 않은 장면입니다'],
  ['model3d: could not draw frame {0*}. {1*}', 'model3d: 프레임 {0}을 그리지 못했습니다. {1}'],
  // vengine-3d/src/mesh.rs
  ['more than 1 million triangles in total', '삼각형이 총 100만 개를 넘습니다'],
  ['there is no mesh to show', '표시할 메시가 없습니다'],
  // vengine-3d/src/motion.rs
  ['parts[{0}] id is empty or duplicated', 'parts[{0}] id가 비어 있거나 중복됩니다'],
  ['parts[{0}] parent not found', 'parts[{0}] parent를 찾을 수 없습니다'],
  [
    'parts[{0}] animation[{1}] is at the same time as the previous key or earlier. Give each key a later time than the one before',
    'parts[{0}] animation[{1}]의 시각이 앞의 키와 같거나 빠릅니다. 키마다 앞보다 늦은 시각을 지정하세요',
  ],
  [
    'parts[{0}] animation cannot be used with move_by and takes at most 256 keys with times between 0 and 1. Scale must be 0.001 to 1000',
    'parts[{0}] animation은 move_by와 함께 쓰지 않고 0~1의 시각으로 최대 256개를 지정하세요. 배율은 0.001~1000입니다',
  ],
  ['the parent relations of the parts form a cycle', '부품의 parent 관계가 순환합니다'],
  ['parts[{0}] transform is out of range', 'parts[{0}] 변환 범위를 벗어났습니다'],
  // vengine-3d/src/rig.rs
  ['the GLB has no animation {0*}', 'GLB에 동작 {0}이 없습니다'],
  ['animation time error', '동작 시간 오류'],
  ['GLB animation key time error', 'GLB 동작 키 시각 오류'],
  ['save the GLB animation as STEP or LINEAR', 'GLB 동작은 STEP 또는 LINEAR로 저장하세요'],
  ['animation output error', '동작 출력 오류'],
  ['GLB rotation key error', 'GLB 회전 키 오류'],
  ['GLB expression key error', 'GLB 표정 키 오류'],
  ['GLB key count error', 'GLB 키 개수 오류'],
  [' and {0*} more', ' 외 {0}개'],
  ['node {0*} not found (available: {1*}{2*})', '노드 {0}이 없습니다(있는 이름: {1}{2})'],
  ['{0*} nodes are named {1*}', '이름이 {1}인 노드가 {0}개입니다'],
  ['the GLB has no scene', 'GLB 장면이 없습니다'],
  ['GLB node count, IK count or blend range error', 'GLB 노드 수, IK 개수 또는 혼합 범위 오류'],
  ['duplicate GLB node', 'GLB 중복 노드'],
  ['GLB bind matrix error', 'GLB 바인드 행렬 오류'],
  ['only triangle meshes are supported', '삼각형 메시만 지원합니다'],
  ['missing GLB positions', 'GLB 위치 누락'],
  ['too many GLB vertices or morphs', 'GLB 정점 또는 모프 수 초과'],
  ['GLB index error', 'GLB 인덱스 오류'],
  ['at most 4 joints per vertex are supported', '정점마다 최대 4개의 관절만 지원합니다'],
  ['missing JOINTS_0', 'JOINTS_0 누락'],
  ['missing WEIGHTS_0', 'WEIGHTS_0 누락'],
  ['joint or weight error', '관절 또는 가중치 오류'],
  ['skin vertex count error', '스킨 정점 수 오류'],
  ['morph size error', '모프 크기 오류'],
  ['normal count error', '법선 수 오류'],
  ['the GLB has no TEXCOORD_{0*}', 'GLB에 TEXCOORD_{0}가 없습니다'],
  ['GLB UV coordinate error', 'GLB UV 좌표 오류'],
  ['joint is not in the active scene', '활성 장면에 없는 관절입니다'],
  ['IK end joint not found', 'IK 끝 관절을 찾을 수 없습니다'],
  ['IK joint count or target error', 'IK 관절 수 또는 목표점 오류'],
  ['the IK chain is too long', 'IK 체인이 너무 깁니다'],
  ['deformed GLB coordinate error', 'GLB 변형 좌표 오류'],
  // vengine-3d/src/texture.rs
  ['embed GLB textures in the file as PNG or JPEG', 'GLB 텍스처는 파일 안에 PNG 또는 JPEG로 포함하세요'],
  ['only PNG or JPEG textures are supported', 'PNG 또는 JPEG 텍스처만 지원합니다'],
  ['GLB image range error', 'GLB 이미지 범위 오류'],
  ['each side of a texture must be 1 to 8192 pixels', '텍스처의 각 변은 1~8192 픽셀이어야 합니다'],
  ['all textures of a material must use the same UV set', '한 재질의 텍스처는 같은 UV 세트를 사용해야 합니다'],
  ['the scene exceeds the texture size limit', '장면의 텍스처 용량을 초과했습니다'],
  // vengine-audio/src/lib.rs
  ['failed to run ffmpeg: {0*}', 'ffmpeg 실행 실패: {0}'],
  // vengine-cli/src/cmd/frame.rs
  [
    '--at {0*}: the time must be seconds (12.5) or look like n03.start, n03.end-0.3 or n19@word',
    '--at {0}: 시각은 초(12.5) 또는 n03.start·n03.end-0.3·n19@단어 꼴이어야 한다',
  ],
  ['failed to save the PNG: {0*}', 'PNG 저장 실패: {0}'],
  ['{0*}: {1*} = {2*}s (frame {3*}), scene {4*}({5*})', '{0}: {1} = {2}초(프레임 {3}), 장면 {4}({5})'],
  // vengine-cli/src/cmd/misc.rs
  ['already there: {0*}', '이미 있다: {0}'],
  ['downloaded: {0*}', '받았다: {0}'],
  ['scene {0*}: {1*}, checking {2*} tiles', '장면 {0}: {1} 타일 {2}개 확인'],
  [
    'already there {0*}, downloaded {1*}, out of coverage {2*}, failed {3*}',
    '이미 있음 {0}, 받음 {1}, 범위 밖 {2}, 실패 {3}',
  ],
  [
    'tiles out of coverage are left empty and the map plate shows there ({0*} covers: {1*})',
    '범위 밖 타일은 비워 두고 그 자리에 지도 판이 보인다({0} 범위: {1})',
  ],
  ['server response: {0*}', '서버 응답: {0}'],
  ['failed: {0*}', '실패: {0}'],
  [
    'this may be a server error. Run the same command again later to download only the missing tiles',
    '서버 오류일 수 있다. 잠시 뒤 같은 명령을 다시 실행하면 못 받은 타일만 받는다',
  ],
  [
    '{0*} covers: {1*}. Outside it, use the worldwide source (s2cloudless-2016)',
    '{0} 범위는 {1}다. 범위 밖이면 전 세계 출처(s2cloudless-2016)를 쓴다',
  ],
  ['no map scene uses imagery', 'imagery를 쓰는 map 장면이 없다'],
  ['failed to download {0*} satellite photo tiles', '위성 사진 타일 {0}개를 받지 못했다'],
  // vengine-cli/src/cmd/narration.rs
  ['narration speaker consistency: {0*}', '내레이션 화자 일관성: {0}'],
  ['the sentence files were not replaced. {0*}', '문장 파일을 교체하지 않았다. {0}'],
  ['wrote split.json', 'split.json을 썼다'],
  ['voice per sentence: {0*}', '문장별 목소리: {0}'],
  ['--cps must be greater than 0: {0*}', '--cps는 0보다 커야 한다: {0}'],
  [
    "The episode's audio/ was not touched. To check with these files, pass this folder with --audio:",
    '회차 audio/는 건드리지 않았다. 확인할 때는 --audio로 이 폴더를 준다:',
  ],
  // vengine-cli/src/main.rs
  [
    'sentences that match below 0.8 (the files were written; check them):',
    '일치도 0.8 미만 문장(파일은 썼다, 확인 필요):',
  ],
  ['error: {0*}', '오류: {0}'],
  // vengine-core/src/audio.rs
  ['{0*}: file not found: {1*}', '{0}: 파일이 없다: {1}'],
  ['{0*}: the sound is empty: {1*}', '{0}: 소리가 비어 있다: {1}'],
  // vengine-core/src/fx/camera.rs
  ['camera[{0}].{1*} {2*} must be between 0 and 1', 'camera[{0}].{1} {2}는 0–1 범위여야 합니다'],
  ['camera[{0}].zoom {1*} must be between {2*} and {3*}', 'camera[{0}].zoom {1}는 {2}–{3} 범위여야 합니다'],
  [
    'camera[{0}].dur {1*} must be greater than 0 and at most {2*}',
    'camera[{0}].dur {1}는 0보다 크고 {2} 이하여야 합니다',
  ],
  ['camera[{0}].aspect "{1}" must be "16:9" or "9:16"', 'camera[{0}].aspect "{1}"는 "16:9" 또는 "9:16"이어야 합니다'],
  ['camera must be an array ([{at, x, y, zoom, dur}])', 'camera는 배열이어야 합니다([{at, x, y, zoom, dur}])'],
  [
    'camera[{0}]: at {1*} is earlier than the previous key (list keys in time order)',
    'camera[{0}]: at {1}이 앞 키보다 이릅니다(키는 시각 순서로)',
  ],
  [
    'camera[{0}]: at ({1*}s) is earlier than the previous key ({2*}s) (list keys in time order)',
    'camera[{0}]: at({1}초)이 앞 키({2}초)보다 이릅니다(키는 시각 순서로)',
  ],
  // vengine-core/src/fx/grade.rs
  ['grade.strength {0*} must be between 0 and 1', 'grade.strength {0}는 0–1 범위여야 합니다'],
  ['grade.color "{0}" must be in "#RRGGBB" format', 'grade.color "{0}"는 "#RRGGBB" 형식이어야 합니다'],
  ['grade.color: tint needs a color ("#RRGGBB")', 'grade.color: tint에는 색("#RRGGBB")이 필요합니다'],
  ['grade.blur {0*} must be between 0 and {1*}', 'grade.blur {0}는 0–{1} 범위여야 합니다'],
  ['grade.vignette {0*} must be between 0 and 1', 'grade.vignette {0}는 0–1 범위여야 합니다'],
  ['grade.grain {0*} must be between 0 and {1*}', 'grade.grain {0}는 0–{1} 범위여야 합니다'],
  [
    'grade: {0*} (mode is mono, sepia, tint, dim or omitted; fields are mode, strength, color, blur, vignette, grain)',
    'grade: {0} (mode는 mono·sepia·tint·dim 또는 생략, 필드는 mode·strength·color·blur·vignette·grain)',
  ],
  // vengine-core/src/fx/transition.rs
  [
    'transition must be a {"type": …, "dur": …} object (got: {0*})',
    'transition은 {"type": …, "dur": …} 객체여야 합니다 (현재: {0})',
  ],
  [
    'transition: {0*} (type is one of dissolve, dip_black, dip_white, zoom, slide, whip, glitch, page, book; fields are type, dur, part, dir, blur)',
    'transition: {0} (type은 dissolve, dip_black, dip_white, zoom, slide, whip, glitch, page, book 중 하나, 필드는 type·dur·part·dir·blur)',
  ],
  [
    'transition.dur {0*} must be greater than 0 and at most {1*} seconds',
    'transition.dur {0}는 0보다 크고 {1}초 이하여야 합니다',
  ],
  ['transition.part can only be used when type is book', 'transition.part는 type이 book일 때만 쓸 수 있습니다'],
  ['transition.dur must be a number', '전환 시간을 초 단위 숫자로 입력하세요'],
  [
    'transition.dir is required for whip (left, right, up, down, in, out)',
    '휩 전환 방향을 left, right, up, down, in, out 중에서 선택하세요',
  ],
  ['transition.blur must be between 0 and 1', '전환 흐림 정도를 0에서 1 사이로 입력하세요'],
  [
    'transition.dir and transition.blur are only available for whip',
    '방향과 흐림 정도는 휩 전환에서만 설정할 수 있습니다',
  ],
  // vengine-core/src/model.rs
  ['unknown beat: {0*}', '알 수 없는 beat: {0}'],
  // vengine-core/src/render.rs
  [
    'number of scene renderers ({0*}) differs from number of scenes ({1*})',
    '장면 렌더러 수({0})와 장면 수({1})가 다르다',
  ],
  ['frame size is 0', '프레임 크기가 0이다'],
  ['invalid frame buffer size', '프레임 버퍼 크기가 잘못됐다'],
  ['audio_cache miss, failed to store: {0*}', 'audio_cache miss 저장 실패: {0}'],
  ['the queue is empty while waiting for frame {0*}', '{0}번 프레임을 기다리는 대기열이 비었다'],
  ['the render job for frame {0*} was aborted', '{0}번 프레임의 렌더링 작업이 중단됐다'],
  // vengine-core/src/scene/raster.rs
  ['the source size changed', '원본 크기가 변경됐다'],
  ['no cache folder', '캐시 폴더가 없다'],
  // vengine-core/src/theme.rs
  ['color is not #RRGGBB: {0*}', '색 값이 #RRGGBB가 아니다: {0}'],
  ['built-in theme: {0*}', '내장 테마: {0}'],
  // vengine-core/src/timeline.rs
  [
    'scene {0*}(title): a title without sentences must be the last scene',
    '장면 {0}(title): 문장 없는 title은 마지막 장면이어야 한다',
  ],
  ['scene {0*}({1*}) has no sentences', '장면 {0}({1})에 문장이 없다'],
  ['scene {0*}: sentence {1*} not found', '장면 {0}의 문장 {1}을 찾을 수 없다'],
  ['scene start times do not match the script order', '장면 시작 시각이 대본 순서와 맞지 않는다'],
  ['{0*}: unknown sentence id {1*}', '{0}: 없는 문장 id {1}'],
  [
    '{0*} — sentence {1*} has no word timing file {2*}. Run `vengine narration words <episode> {3*}` first',
    '{0} — 문장 {1}의 단어 시각 파일 {2}이 없다. 먼저 `vengine narration words <episode> {1}`를 실행한다',
  ],
  [
    '{0*} — word timing file {1*} is older than {2*}.wav. Run `vengine narration words <episode> {3*}` again',
    '{0} — 단어 시각 파일 {1}이 {2}.wav보다 오래됐다. `vengine narration words <episode> {2}`를 다시 실행한다',
  ],
  [
    '{0*}: word not found in the script of sentence {1*} or in the whisper words (occurrence #{2*}). Script: {3*} / whisper words: {4*}',
    '{0}의 단어를 문장 {1}의 대본과 whisper 단어에서 찾지 못했다(#{2}번째). 대본: {3} / whisper 단어: {4}',
  ],
  [
    '{0*}: {1*} — sentence {2*} has no word timing file {3*}. Run `vengine narration words <episode>` first',
    '{0}: {1} — 문장 {2}의 단어 시각 파일 {3}이 없다. 먼저 `vengine narration words <episode>`를 실행한다',
  ],
  [
    '{0*}: {1*} — word timing file {2*} is older than {3*}.wav (the WAV was made again). Run `vengine narration words <episode> {4*}` again',
    '{0}: {1} — 단어 시각 파일 {2}이 {3}.wav보다 오래됐다(WAV를 다시 만들었다). `vengine narration words <episode> {3}`를 다시 실행한다',
  ],
  [
    '{0*}: {1*}: word not found in the script of sentence {2*} or in the whisper words (occurrence #{3*}). Script: {4*} / whisper words: {5*}',
    '{0}: {1}의 단어를 문장 {2}의 대본과 whisper 단어에서 찾지 못했다(#{3}번째). 대본: {4} / whisper 단어: {5}',
  ],
  // vengine-core/src/validate.rs
  ['duplicate sentence id {0*}', '문장 id {0}가 중복되었습니다'],
  ['scene {0*} refers to sentence {1*}, which does not exist', '장면 {0}이 존재하지 않는 문장 {1}를 참조합니다'],
  ['sentence {0*} does not belong to any scene', '문장 {0}가 어떤 장면에도 속하지 않습니다'],
  ['sentence {0*} is in both scene {1*} and scene {2*}', '문장 {0}가 장면 {1}과 장면 {2}에 겹쳐 있습니다'],
  ['the sentences of scene {0*} are not consecutive in script order', '장면 {0}의 문장이 대본 순서상 연속이 아닙니다'],
  ['scene {0*} comes earlier in the script than the scene before it', '장면 {0}이 앞 장면보다 대본 순서가 앞섭니다'],
  [
    'scene {0*}({1*}) has no sentences. Only a title scene may be empty',
    '장면 {0}({1})에 문장이 없습니다. title 장면만 비울 수 있습니다',
  ],
  [
    'scene {0*}(title): title can appear only once, as the last scene without sentences (use card for an opening card)',
    '장면 {0}(title): title은 문장 없이 마지막 장면으로 한 번만 둘 수 있습니다(시작 카드는 card를 씁니다)',
  ],
  [
    'scene {0*}(title): title must have empty lines (use card for a text card with sentences)',
    '장면 {0}(title): title은 lines를 비워야 합니다(문장이 있는 글자 카드는 card를 씁니다)',
  ],
  [
    'scene {0*}: signature is allowed only on the first scene (the signature plays at the very start of the video)',
    '장면 {0}: signature는 첫 장면에만 줄 수 있습니다(시그니처는 영상 맨 앞에 나온다)',
  ],
  ['{0*} has no rights (or source)', '{0}에 rights(또는 source)가 없습니다'],
  [
    'the time at {0*} refers to sentence {1*}, which does not exist',
    '{0}의 시각이 존재하지 않는 문장 {1}를 참조합니다',
  ],
  ['scene {0*}({1*}): {2*}', '장면 {0}({1}): {2}'],
  ['question structure: {0*}', '질문 구조: {0}'],
  ['scene {0*}(screen {1*}): {2*}', '장면 {0}(화면 {1}): {2}'],
  ['top-level {0*}', '최상위 {0}'],
  ['speaker: sentence {0*}: {1*}', '화자: 문장 {0}: {1}'],
  ['speaker: {0*}', '화자: {0}'],
  ['scene {0*}({1*})', '장면 {0}({1})'],
  [
    'transition is not allowed on the first scene (there is no scene before it)',
    'transition은 첫 장면에는 둘 수 없습니다(앞 장면이 없다)',
  ],
  ['has speaker "{0}" but there is no top-level speakers', 'speaker "{0}"가 있지만 최상위 speakers가 없습니다'],
  ['speakers.{0*}.name is empty (the subtitle name tag text)', 'speakers.{0}.name이 비어 있습니다(자막 이름표 글자)'],
  ['speakers.{0*}.color is not #RRGGBB: {1*}', 'speakers.{0}.color가 #RRGGBB가 아닙니다: {1}'],
  [
    'speaker is missing (in an episode with speakers, every sentence names its speaker)',
    'speaker가 없습니다(speakers가 있는 회차는 모든 문장에 화자를 적는다)',
  ],
  ['speaker "{0}" is not in speakers (available: {1*})', 'speaker "{0}"가 speakers에 없습니다(있는 화자: {1})'],
  [
    'there is no main question (question: "main"). Put one on the first sentence',
    '큰 질문(question: "main")이 없습니다. 첫 문장에 하나 둡니다',
  ],
  [
    'there are {0*} main questions (main) ({1*}). Keep only the one on the first sentence',
    '큰 질문(main)이 {0}개입니다({1}). 첫 문장 하나만 둡니다',
  ],
  [
    'the main question (main) must be the first sentence ({0*}) (first 3 seconds rule). Now: {1*}',
    '큰 질문(main)은 첫 문장({0})이어야 합니다(첫 3초 규칙). 지금: {1}',
  ],
  [
    'mid question {0*} is the last sentence. Answer it in the very next sentence',
    '중간 질문 {0}가 마지막 문장입니다. 바로 다음 문장에서 답합니다',
  ],
  [
    'sentence right after mid question {0*} is also a question: {1*}. The sentence after a question must be an answer',
    '중간 질문 {0} 바로 다음 문장 {1}도 질문입니다. 질문 다음 문장은 답이어야 합니다',
  ],
]
