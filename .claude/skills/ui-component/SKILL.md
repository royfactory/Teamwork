---
name: ui-component
description: 세아위브 디자인 시스템(packages/ui)에 컴포넌트를 추가하거나 바꿀 때 사용한다. 06 문서 규격, 시맨틱 토큰, 상태, 다크 테마, 키보드와 스크린리더 접근성, 대비 검사를 지킨다.
---

# UI 컴포넌트 추가

## 1. 규격 확인
- `document/06-design-system.md` §5에서 컴포넌트 규격(크기, 변형, 상태)을 찾는다. 없으면 가장 비슷한 컴포넌트의 규칙을 따르고, 규격을 06에 추가한다(`doc-sync`)
- 이미 있는 컴포넌트를 확장할 수 있는지 먼저 본다. 비슷한 컴포넌트를 새로 만들지 않는다

## 2. 위치
- 범용 → `packages/ui/src/primitives/`
- 메신저 전용(메시지, 사이드바, 리액션 …) → `packages/ui/src/messenger/`
- 특정 화면 하나에서만 쓰이고 데이터와 엮여 있다 → `apps/web/src/features/<기능>/` (이 스킬의 대상이 아니다)

## 3. 구현 규칙
- Radix UI 기본 요소가 있으면 그 위에 만든다(Dialog, DropdownMenu, Tooltip, Popover, Tabs …)
- 스타일은 **시맨틱 토큰 클래스만** 쓴다: `bg-canvas`, `bg-subtle`, `text-fg`, `text-fg-muted`, `text-fg-link`, `bg-primary` …
  - ❌ `#0077C8`, `bg-blue-600`, `text-[#181B31]`
- 변형은 `cva`(class-variance-authority)로 정의한다. `variant`, `size` 이름은 06 표와 같게 한다
- 데이터와 문자열은 props로만 받는다. 스토어, API, i18n을 import하지 않는다
- 모든 상태를 구현한다: default / hover / active / focus-visible / disabled / loading / error. 메신저 컴포넌트는 06 §5.2의 상태 목록 전부
- **상태를 색만으로 구분하지 않는다**(굵기, 막대, 아이콘, 모양을 함께 쓴다)
- 모션은 토큰(`duration-fast` …)을 쓰고, `prefers-reduced-motion`을 지킨다

## 4. 접근성
- [ ] 키보드만으로 모든 동작을 할 수 있다 (Tab, Enter/Space, Esc, 방향키)
- [ ] `focus-visible` 링: 밝은 면에서는 `border.focus`, 사이드바(어두운 면)에서는 흰색
- [ ] 아이콘만 있는 버튼에 `aria-label`과 툴팁
- [ ] 역할과 상태 ARIA(`aria-pressed`, `aria-expanded`, `aria-current` …)
- [ ] 모달은 포커스를 가두고, 닫으면 원래 위치로 포커스를 되돌린다

## 5. 검증
- 라이트와 다크 테마에서 모두 확인한다
- 새 텍스트·배경 조합을 만들었다면 `packages/config/tokens` 대비 검사를 돌린다(4.5:1 미만이면 실패). 새 조합은 06 §2.4 표에 추가한다
- 단위 테스트(Testing Library): 역할로 찾을 수 있는지, 키보드 동작, 비활성 상태
- 끝나면 `design-reviewer` 서브에이전트에 검토를 요청한다
