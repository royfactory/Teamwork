# packages/config — 공용 설정과 디자인 토큰

- `tokens/`: `primitives.json`, `semantic.light.json`, `semantic.dark.json`, `build.ts` (06 §7)
  - 빌드 결과: CSS 변수(`apps/web`), Tailwind preset, **대비 검사**
  - 대비 검사: 시맨틱 텍스트·배경 쌍이 4.5:1 미만이면 빌드를 실패시킨다 (06 §2.4)
- `eslint/`: 공용 규칙. 의존성 방향 강제(`import/no-restricted-paths`, 07 §2), primitive 색 클래스 사용 금지
- `tsconfig/`: `base.json`(strict), `react.json`, `node.json`
- `tailwind/`: 토큰을 연결한 preset

## 규칙
- 토큰 값을 바꾸면 06 문서의 표(§2)와 대비 검증표(§2.4)도 함께 고친다
- 브랜드 기준색은 CI 블루 `#0077C8`이다. 네이비 `#181B31`은 텍스트(Ink) 색이다
