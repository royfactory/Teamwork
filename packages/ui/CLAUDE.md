# packages/ui — 디자인 시스템 컴포넌트

기준은 `document/06-design-system.md`다. 새 컴포넌트는 `ui-component` 스킬로 만든다.

- `src/primitives/`: Button, IconButton, Input, Select, Avatar, PresenceDot, Badge, Tooltip, Menu, Modal, Toast, Banner, Tabs, Skeleton, EmptyState (06 §5.1)
- `src/messenger/`: WorkspaceRail, SidebarItem, MessageItem, MessageToolbar, ReactionChip, ThreadSummary, Composer 셸, DateDivider 등 (06 §5.2)
- `src/hooks/`: 포커스 관리, 키보드 단축키, `prefers-reduced-motion` 등
- `assets/brand/`: 회사 로고 원본 SVG. 로고 사용 규정은 06 §0.3을 따른다

## 규칙
- Radix UI 기본 요소 위에 Tailwind **시맨틱 토큰**만 입힌다. hex 값이나 primitive 색(`blue-600`)을 쓰지 않는다
- 데이터는 props로만 받는다. 스토어, API, i18n 인스턴스를 import하지 않는다. 문자열도 props로 받는다
- 모든 컴포넌트는 라이트·다크 테마, 키보드 조작, 보이는 포커스 링, 필요한 ARIA 속성을 지원해야 한다
- 상태를 색만으로 구분하지 않는다(굵기, 막대, 아이콘, 모양을 함께 쓴다)
- 아이콘은 `lucide-react`. 아이콘만 있는 버튼에는 `aria-label`과 툴팁을 단다
- 로고 이미지를 바꾸거나 색을 입히지 않는다
