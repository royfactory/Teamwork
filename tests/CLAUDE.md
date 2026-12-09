# tests — E2E와 부하 테스트

- `e2e/`: Playwright. 핵심 흐름은 가입 → 워크스페이스 → 채널 → 메시지 → 스레드 → 검색 → 알림 (04 §13)
  - 실시간 기능은 **브라우저 컨텍스트 2개 이상**으로 검증한다(보내는 사람과 받는 사람)
  - 한글 IME는 `compositionstart/update/end` 이벤트를 흉내 내서 검증한다 (MSG-01)
  - 데스크톱은 Playwright `_electron`으로 알림 브리지, 딥링크, 트레이를 검증한다
- `load/`: k6. WebSocket 2,000 연결, 초당 50 메시지일 때 전달 지연 p95 ≤ 300ms (02 §4). 절차·결과는 `load/README.md`
  - 개발 서버(`pnpm dev`)와 분리된 **부하 인스턴스**(`load/instance.sh`, api 4100·gateway 4101, DB `weave_load`, Redis 6390)에서만 돌린다. 카오스(`load/chaos/run-case.sh`)도 이 인스턴스의 프로세스만 죽인다
  - 같은 머신에서 잰 수치는 참고용이다. 운영 판단은 분리된 부하 발생기로 다시 잰다(document/08 T12)

## 규칙
- 테스트 이름은 요구사항 ID로 시작한다: `test('THR-03 채널에도 보내기 …')`
- 셀렉터는 `getByRole`과 접근 가능한 이름을 먼저 쓴다. CSS 클래스 셀렉터는 쓰지 않는다
- 고정 대기(`waitForTimeout`)를 쓰지 않는다. 조건을 기다린다
- **여러 에이전트가 동시에 E2E를 돌릴 때는 각자 다른 결과 폴더를 쓴다**: `pnpm --filter @weave/e2e test:e2e --output=test-results/<에이전트 이름>`. 같은 `test-results/`를 쓰면 서로의 첨부·추적 파일을 지운다
- 접근성은 `@axe-core/playwright`로 검사한다(`specs/ux-a11y.spec.ts`, WCAG 2.1 A·AA, serious·critical이면 실패). 좁은 화면은 360·767px, 넓은 화면은 1280px으로 본다(`specs/ux-04-responsive.spec.ts`)
- 새 REST 경로·이벤트를 추가하면 서버의 `test/integration/adm03-all-routes.test.ts`, `test/realtime/adm03-event-audience.test.ts` 분류표에도 넣는다(넣지 않으면 실패한다, ADM-03)
