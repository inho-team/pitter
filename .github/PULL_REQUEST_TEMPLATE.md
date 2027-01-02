<!-- UI copy rules: AGENTS.md and .agents/skills/ui-copy/SKILL.md. English first, Korean after the slash. / 사용자 문구 규칙은 AGENTS.md를 따릅니다. -->

## Summary / 요약

<!-- What changed and why, in one or two lines. / 무엇을 왜 바꿨는지 한두 줄로 적습니다. -->

External contributors must propose the change in an issue first. Open a PR only after a maintainer agrees in that issue. Link the agreement below.

외부 기여자는 먼저 이슈로 변경을 제안하세요. 관리자가 해당 이슈에서 동의한 뒤에만 PR을 열고 아래에 동의한 댓글의 링크를 남겨 주세요.

Closes #
<!-- Does not close an issue? Use Refs # instead. / 이슈를 닫지 않으면 Refs #로 적습니다. -->

## Change type / 변경 유형

- [ ] Feature / 기능
- [ ] Bug fix / 버그 수정
- [ ] Refactor / 리팩토링
- [ ] Docs or rules / 문서·규칙
- [ ] Release or CI / 배포·CI

## Self-check / 자체 점검

- [ ] **UI copy / 사용자 문구** — No prompt constraint, database column or enum, internal state or implementation detail leaks into a button, screen, toast or error. Mark `N/A` if no screen text changed. / 버튼·화면·토스트·오류 문구에 프롬프트 제약, DB 컬럼·enum, 내부 상태·구현 설명이 새지 않았습니다. (문구 변경이 없으면 `해당 없음`)
- [ ] **Chat-first / 채팅 우선** — Worktrees and workspaces stay internal and are never exposed to the user. Mark `N/A` if no screen text changed. / 내부 워크트리·워크스페이스 개념을 사용자에게 노출하거나 고르게 하지 않습니다. (문구 변경이 없으면 `해당 없음`)
- [ ] **Secrets and personal data / 보안·비밀값** — No tokens, keys, personal data, private IP addresses or local absolute paths. / 토큰·키·개인정보·사설 IP·로컬 절대경로가 없습니다.
- [ ] **Storage and compatibility / DB·호환성** — Existing migration files are unchanged and existing data still works. Mark `N/A` if not applicable. / 기존 마이그레이션 파일을 바꾸지 않았고 하위 호환성을 확인했습니다. (해당 없으면 `해당 없음`)
- [ ] **Verification / 검증** — The tests, build, lint or manual checks you ran and their results are written below. / 실행한 테스트·빌드·린트 또는 수동 확인 결과를 아래에 적었습니다.
- [ ] **Contribution terms / 기여 조건** — By submitting this PR I agree to the Contributor License Grant in RIGHTS.md. / 이 PR을 제출하면 RIGHTS.md의 기여 이용허락에 동의합니다.

## Verification / 검증 결과

<!-- e.g. pnpm check passed, gitleaks clean, checked on Windows and Android. / 예: pnpm check 통과, gitleaks 통과, Windows·Android 수동 확인 -->

## Notes / 참고

<!-- Affected screens, follow-ups, known limits. / 영향받는 화면, 후속 작업, 남은 제한을 적습니다. -->

<!-- After merge, follow AGENTS.md and .agents/skills/dev-verify-pr/SKILL.md to verify the merged commit, retire the worktree and delete the unused remote branch. Report anything retained and why. -->
