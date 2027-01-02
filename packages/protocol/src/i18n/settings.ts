const labels = new Map<string, string>([
  ['Instructions', '지침'],
  ['Name', '이름'],
  ['Role', '역할'],
  ['Model', '모델'],
  ['Agent', '에이전트'],
  ['Reasoning effort', '추론 강도'],
  ['Response style', '응답 방식'],
  ['Teams', '소속 팀'],
  ['Members', '팀원'],
  ['Team lead', '팀장'],
  ['Team', '팀'],
  ['Language', '언어'],
  ['Concurrent tasks', '동시 작업 수'],
  ['Keep awake', '절전 방지'],
  ['Keep display on', '화면 켜 두기'],
  ['Permissions', '권한'],
  ['Responsibilities', '담당 업무'],
  ['Color', '색상'],
  ['Workflow', '진행 방식'],
  ['Work folder', '작업 폴더'],
  ['Instruction profile', '지침 프로필'],
  ['Default folder', '기본 작업 위치'],
  ['Task selection', '작업 선택'],
  ['Start tickets automatically', '티켓 자동 시작'],
  ['Default', '기본값'],
  ['On', '켬'],
  ['Off', '끔'],
  ['None', '없음'],
  ['Personal', '개인'],
  ['Project', '프로젝트'],
  ['Group', '작업 그룹'],
  ['Current', '현재'],
  ['Proposed', '변경'],
  ['Tone', '말투'],
  ['When stuck', '막혔을 때'],
  ['Report length', '보고 길이'],
  ['Work style', '작업 방식'],
  ['Traits', '특징'],
  ['Length', '길이'],
])
// Continuation lines are indented. Never translate a value supplied by the user.
export function koreanSettingsPreview(text: string) {
  return text
    .split('\n')
    .map((line) => {
      const at = line.indexOf(' · ')
      if (at < 0) return labels.get(line) ?? line
      return (labels.get(line.slice(0, at)) ?? line.slice(0, at)) + line.slice(at)
    })
    .join('\n')
}
