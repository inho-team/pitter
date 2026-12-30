// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const deviceKorean: [en: string, ko: string][] = [
  // adb.ts
  ['Invalid adb serial format', 'adb serial 형식이 올바르지 않다'],
  ['Stream ended at {0}/{1} bytes', '스트림이 {0}/{1}바이트에서 끝났다'],
  ['The adb stream is closed', 'adb 스트림이 닫혔다'],
  ['Unknown adb response: {0}', '알 수 없는 adb 응답: {0}'],
  ['Invalid adb response length', 'adb 응답 길이가 올바르지 않다'],
  ['Unknown sync response: {0}', '알 수 없는 sync 응답: {0}'],
  // agent-session.ts
  ['There is no page', 'page가 없다'],
  // emulator.ts
  ['no info', 'info 없음'],
  // errors.ts
  ['{0}: cannot tell whether the request was handled.', '{0}: 요청이 처리됐는지 알 수 없다.'],
  [
    'The conversation cannot be cleared right now. Send /clear again after the current work or pending question is finished.',
    '지금은 대화를 비울 수 없다. 하던 일이나 기다리는 질문이 끝난 뒤 /clear를 다시 보낸다.',
  ],
  [
    'Auto-approval is not available on this device or account. Choose another permission.',
    '이 기기나 계정에서는 자동 승인을 쓸 수 없다. 다른 권한을 고른다.',
  ],
  ['This question is already finished or has changed.', '이미 끝났거나 바뀐 질문이다.'],
  ['This message was already delivered or is gone.', '이미 전달됐거나 없어진 메시지다.'],
  ['This message changed in the meantime.', '그 사이 바뀐 메시지다.'],
  // serve-sim.ts
  ['The serve-sim video configuration is truncated', 'serve-sim 영상 설정이 잘렸다'],
  ['The length of a serve-sim video chunk does not match', 'serve-sim 영상 조각의 길이가 맞지 않는다'],
  // speech.ts
  ['No dictation model is selected.', '받아쓰기 모델을 고르지 않았다.'],
  [
    'Several dictations are already running on this device. Try again in a moment.',
    '이 기기에서 받아쓰기가 이미 여러 개 돌고 있다. 잠시 뒤 다시 한다.',
  ],
  [
    'Dictation was interrupted. It was started again on another screen or was idle for too long.',
    '받아쓰기가 끊겼다. 다른 화면에서 새로 시작했거나 오래 멈춰 있었다.',
  ],
]
