# 디자인 시스템

> 기준 문서: [03-requirements.md](./03-requirements.md) §15 UX, [04-architecture.md](./04-architecture.md) §4 (`packages/ui`, `packages/config`)
> 브랜드 참고: 세아상역 CI 및 기업 사이트 <https://www.sae-a.com> (2026-12-08 확인)
> 작성일: 2026-12-08 · 갱신: 2026-12-09 (M4 점검, ADM 점검, UX 단계 점검: 중단점·글꼴 호스팅·줄바꿈·복수형) · 상태: **초안 (v0.4)**. v0.2에서 브랜드 기준색을 CI 블루로 바꾸고 회사 로고 사용 규정을 추가했다.

---

## 0. 브랜드 출처 분석

### 0.1 추출한 값
CI 로고 이미지는 픽셀을 분석했고, 사이트 색과 글꼴은 HTML과 인라인 CSS(Elementor 전역 키트 `elementor-kit-6`, 테마 스타일)에서 추출했다.

| 구분 | 추출 값 | 출처 / 쓰이는 곳 |
|---|---|---|
| **CI 블루** | **`#0077C8`** | **로고 워드마크와 심볼에 쓰인 단색.** `saeatrading-1.png`의 불투명 픽셀 100%가 이 색이다 |
| CI 화이트 | `#FFFFFF` | 어두운 배경용 로고 `logo-light-1.png` |
| 사이트 Secondary | `#0076BD` | `--e-global-color-secondary`. 강조 텍스트, 스크롤 인디케이터. CI 블루와 사실상 같은 색이라 **`#0077C8`로 통일**한다 |
| 하이라이트 배경 | `#0076BD14` (블루 8%) | 강조 텍스트 뒤 배경 (`.lqd-highlight-inner`) |
| Bright blue | `#007FFF` | 그라데이션 시작색(115°), 메뉴 활성·호버 |
| 제목 텍스트 | `#181B31` (딥 네이비) | `--e-global-color-primary`. h1~h3 **텍스트** 색. 브랜드 색이 아니라 글자 색으로 쓰인다 |
| 섹션 배경 | `#F4F5F0` (웜 오프화이트) | 주요 섹션 배경 |
| 그라데이션 | `#184341` (딥 파인 그린) | `--color-gradient-start/stop` |
| 본문 텍스트 | `#737373` / `#7A7A7A` | 본문 색 |
| 글꼴 | **Pretendard** (`pretendard`, `pretendard-bold` 700, `pretendard-black` 900) | 본문 400 / 제목 700 / 디스플레이 900. 회사 사이트는 jsDelivr `pretendard@v1.3.8`을 쓴다. 앱은 CDN 없이 `pretendard@1.3.9`를 직접 호스팅한다(§3.1) |
| 타이포 스케일 | 본문 19px·행간 1.73 / h1 52px·1.15 / h2 42px·1.2·자간 -0.2px | 마케팅 사이트 기준 |
| 모서리 | 카드 20px, 활성 pill 25px | `.lqd-lp`, 페이지네이션 |
| 톤 | "Trustworthy · Operation Excellence · Partnership Alignment", "WEAR SAE-A, SHARE SAE-A", "Making the World Beautiful Through the Dream of Textiles" | 신뢰, 정돈, 협업, 섬유 |

> **브랜드 기준색은 CI 블루 `#0077C8`이다.** 사이트 테마의 primary 변수(`#181B31`)는 제목 글자 색으로만 쓰이므로, 이 시스템에서도 **텍스트용 뉴트럴(Ink)**로만 쓴다.
> 사이트의 `--e-global-color-accent: #61CE70`은 Elementor 기본값이 남은 것이고 실제 화면에서는 쓰이지 않는다. 그래서 채택하지 않았다.

### 0.2 메신저에 옮기는 방식
| CI / 사이트 특성 | 적용 |
|---|---|
| CI 블루 단색 로고 | **CI 블루 계열의 딥 블루 사이드바 + 흰 메시지 영역 + 웜 오프화이트 보조 면.** 버튼, 현재 대화방, 멘션 등 핵심 강조색도 CI 블루 |
| 네이비 제목 텍스트 | 본문과 제목 글자 색(Ink) |
| 블루 하이라이트 텍스트와 8% 배경 | **멘션 강조, 선택 상태**에 같은 공식(CI 블루 + 8% 틴트) 적용 |
| Bright blue 그라데이션 | 온보딩, 빈 화면 일러스트, 포커스 링 등 **장식 요소에만** 사용 |
| Pretendard Bold/Black 제목 | 앱 UI는 400/500/600/700을 쓰고, 900은 온보딩 헤드라인에만 쓴다 |
| 19px 본문 (마케팅용) | 메신저는 정보 밀도가 중요하므로 **15px**을 기본으로 한다 |
| 20px 라운드 카드 | 모달, 카드는 16~20px. 밀도가 높은 컨트롤은 8px |

> 01 문서의 원칙대로 Slack의 이름, 색상(오버진 사이드바 등), 아이콘, 일러스트는 사용하지 않는다.

### 0.3 회사 로고 사용 규정 (사용 승인됨, 2026-12-08)
| 위치 | 사용할 로고 | 규격 |
|---|---|---|
| 로그인 / 회원가입 화면 | 컬러 워드마크(`#0077C8`, 흰 배경) | 높이 32px, 카드 위 가운데 |
| 워크스페이스 레일 상단 | 흰색 **심볼만** (워드마크 왼쪽의 엠블럼) | 28×28px, 클릭하면 홈으로 |
| 사이드바 하단 / 정보 창 | 흰색 워드마크 | 높이 16px, `text.sidebar-muted` 정도의 존재감(opacity .7) |
| 앱 아이콘, 파비콘, 트레이 | 흰색 심볼 + CI 블루 배경 | §6 |
| 이메일 알림 헤더 | 컬러 워드마크 | 높이 24px (NOTI-06) |
| 온보딩 / 빈 화면 | 사용하지 않는다 | 일러스트와 그라데이션만 |

- **여백**: 로고 주위에 심볼 높이의 50% 이상을 비운다.
- **최소 크기**: 워드마크 높이 14px, 심볼 16px.
- **금지**: 색 바꾸기(CI 블루, 흰색 외), 늘리거나 줄여서 비율 바꾸기, 그림자·외곽선 효과, 복잡한 사진이나 그라데이션 위에 올리기(단색 면 위에만).
- **원본 파일 확보 필요**: 사이트에 있는 파일은 저해상도 PNG(247×41, 77×22)뿐이다. **SVG나 AI 원본을 브랜드 담당 부서에서 받아** `packages/ui/assets/brand/`에 둔다. 앱 아이콘(최대 1024px)과 고해상도 화면에 필요하다.

---

## 1. 디자인 원칙

1. **신뢰감 있는 정돈 (Trustworthy)**: CI 블루와 차분한 Ink 텍스트, 넉넉한 여백, 절제된 장식. 업무 도구답게 차분하게 만든다.
2. **빠른 판독 (Operation Excellence)**: 안 읽음, 멘션, 상태를 한눈에 구분할 수 있게 한다. 색만으로 구분하지 않고 굵기, 뱃지, 아이콘, 막대를 함께 쓴다.
3. **함께 일하는 느낌 (Partnership)**: 아바타, 리액션, 스레드 참여자처럼 "사람"이 드러나는 요소를 따뜻한 웜톤 면 위에 둔다.
4. **접근성은 기본값**: 모든 텍스트와 배경 조합은 WCAG AA(4.5:1) 이상이어야 한다(§2.4에서 계산으로 검증). 키보드 포커스는 항상 보여야 한다(UX-06).

---

## 2. 컬러

### 2.1 브랜드 팔레트 (Primitive)

**Blue (브랜드)**: 기준색 `blue-600 = #0077C8` (CI), 밝은 보조색 `blue-bright = #007FFF`
| 50 | 100 | 200 | 300 | 400 | 500 | **600** | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|
| `#EBF4FB` | `#D4E9F7` | `#A8D2EF` | `#70B4E3` | `#3A98D6` | `#1A86CF` | **`#0077C8`** | `#005FA0` | `#004878` | `#003459` | `#00243F` |
> `blue-50 #EBF4FB`는 흰 배경에 CI 블루를 8% 겹친 색이다. 사이트의 하이라이트 배경과 같은 공식이다. `blue-900`/`950`은 CI 블루와 색상(hue)이 같고 명도만 낮춘 값으로, 사이드바와 레일에 쓴다.

**Ink (텍스트용 뉴트럴)**: 기준색 `ink-900 = #181B31` (사이트 제목 색). 블루 기운이 도는 회색이라 CI 블루와 잘 어울린다.
| 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | **900** | 950 |
|---|---|---|---|---|---|---|---|---|---|---|
| `#F3F4F8` | `#E4E6EF` | `#C9CCDC` | `#A0A5BE` | `#8A90AD` | `#62688A` | `#4A5070` | `#2A2F4A` | `#1E2238` | **`#181B31`** | `#0F1120` |

**Sand**: 웜 뉴트럴, 기준색 `sand-100 = #F4F5F0`
| 50 | **100** | 200 | 300 | 400 | 500 |
|---|---|---|---|---|---|
| `#FAFAF7` | **`#F4F5F0`** | `#E8E9E2` | `#D6D8CE` | `#B4B7AA` | `#8C8F83` |

**Pine**: 기준색 `pine-900 = #184341`. 그라데이션과 일러스트에만 쓴다
| 50 | 100 | 300 | 500 | 700 | **900** |
|---|---|---|---|---|---|
| `#EEF5F4` | `#D5E7E5` | `#7FB3AE` | `#2F7570` | `#1F5753` | **`#184341`** |

**Semantic 원색**
| 이름 | 값 | 용도 |
|---|---|---|
| green-600 | `#1E9E6A` | 온라인 프레즌스, 성공 |
| red-600 | `#D93A3F` | 멘션 뱃지, 오류, 삭제 버튼 |
| amber-500 | `#E8A317` | 경고, 임시 저장 아이콘 |
| amber-50 | `#FDF6E3` | 경고 배너 배경, 점프한 메시지 강조 |

### 2.2 시맨틱 토큰: 라이트 테마

| 토큰 | 값 | 용도 |
|---|---|---|
| `bg.canvas` | `#FFFFFF` | 메시지 영역, 모달 |
| `bg.subtle` | `sand-100 #F4F5F0` | 우측 패널 헤더, 입력창 툴바, 코드블록, 설정 화면 배경 |
| `bg.muted` | `sand-50 #FAFAF7` | 메시지 호버 |
| `bg.rail` | `blue-950 #00243F` | 워크스페이스 레일 |
| `bg.sidebar` | **`blue-900 #003459`** | 사이드바 (CI 블루 계열 딥 블루) |
| `bg.sidebar-hover` | `rgba(255,255,255,0.08)` | 사이드바 항목 호버 |
| `bg.sidebar-active` | **`blue-600 #0077C8`** (CI 블루) + 왼쪽 흰 막대 3px | 현재 대화방. 사이드바와의 색 대비가 2.73이라 비텍스트 기준(3:1)에 못 미친다. 그래서 흰 막대와 흰 굵은 글씨를 함께 써서 구분한다 |
| `bg.mention` | `blue-50 #EBF4FB` | 나를 멘션한 메시지 배경 (MSG-03) |
| `bg.mention-bar` | `blue-600` | 멘션 메시지 왼쪽 3px 막대, 나를 멘션한 칩 배경(흰 글자 4.70) |
| `bg.broadcast` / `text.broadcast` | `amber-50` / `#7A5200` (6.42) | `@channel`·`@here` 칩 (MSG-03) |
| `border.selected` | `blue-600` (canvas 4.70) | 내가 누른 리액션 칩 테두리 (MSG-07) |
| `status.away` | `ink-400` (canvas 3.15, sidebar 4.08) | 자리 비움 원 테두리 (PRES-01) |
| `bg.highlight` | `amber-50 #FDF6E3` | 검색이나 링크로 점프한 메시지를 잠시 강조 (MSG-09) |
| `bg.tooltip` | `ink-900 #181B31` (다크도 같음, `border.default` 테두리) | 툴팁 배경 + 흰 `caption` (§5.1 Tooltip) |
| `bg.lightbox` / `bg.lightbox-hover` | `ink-950 #0F1120` (다크도 같음). 라이트박스 배경은 92%, 이미지 격자 "+N" 덮개는 70%, GIF 배지 80% / 버튼 호버 `rgba(255,255,255,0.12)` | 흰 글자·아이콘 (FILE-02, 2026-12-09 추가) |
| `code.keyword` / `string` / `number` / `function` / `type` / `comment` | `#8A3FA0` / `#2D6E2D` / `#A4471C` / `blue-700` / `#2F7570` / `ink-500` | 코드블록 구문 강조 (MSG-02, §5.3). 배경은 `bg.subtle` |
| `text.primary` | `ink-900 #181B31` | 본문, 제목 |
| `text.secondary` | `ink-600 #4A5070` | 보조 정보 (채널 주제, 메타) |
| `text.tertiary` | `ink-500 #62688A` | 시간, 플레이스홀더, 비활성 |
| `text.link` | `blue-700 #005FA0` | 텍스트 링크, @멘션 칩 텍스트 |
| `text.brand` | `blue-600 #0077C8` | 흰 배경 위 브랜드 강조 텍스트(16px 이상 굵은 글씨, 제목) |
| `text.on-brand` | `#FFFFFF` | 블루 위 텍스트 |
| `text.sidebar` | `#C9DDEE` | 사이드바 기본 텍스트 |
| `text.sidebar-muted` | `#8FB0CC` | 음소거 채널, 섹션 제목 |
| `text.sidebar-unread` | `#FFFFFF` + `font-weight 700` | 안 읽은 대화방 |
| `border.default` | `ink-100 #E4E6EF` | 구분선, 카드 테두리 |
| `border.strong` | `ink-500 #62688A` | 입력창·스위치 테두리. 📝 **보정 (2026-12-08)**: 처음 `ink-300`(흰 배경 2.38)은 비텍스트 3:1에 못 미쳐 `ink-500`(흰 5.43, subtle 4.96)으로 바꿨다 |
| `border.sidebar` | `rgba(255,255,255,0.1)` | 사이드바 헤더 구분선 |
| `border.focus` | `blue-bright #007FFF`, 2px + 2px offset. 사이드바 위에서는 흰색 | 포커스 링 |
| `action.primary` | `blue-600 #0077C8` → hover `blue-700` → active `blue-800` | 기본 버튼 |
| `action.danger` | `red-600 #D93A3F` → hover `#B42D32` (`action.danger-hover`, 흰 글자 6.25) | 삭제·비활성화 버튼 **배경** |
| `text.danger` | `#B42D32` | 위험·오류 **글자**(오류 문구, 새 메시지 구분선 라벨, 전송 실패). 📝 **보정 (2026-12-08)**: `red-600`을 글자에 쓰면 subtle 4.15, highlight 4.21로 AA 미달이라 배경용과 글자용 토큰을 나눴다 |
| `status.online` | `green-600 #1E9E6A` | |
| `status.away` | 테두리만 있는 원 `ink-400` | 색 외에 모양으로도 구분 |
| `status.dnd` | `ink-400` + 🌙 글리프 | |
| `badge.mention` | `red-600` 배경 + 흰 텍스트 | 멘션 수 |
| `badge.count` | `ink-600` 배경 + 흰 텍스트 (7.86) | 일반 개수 뱃지 |
| `brand.gradient` | `linear-gradient(115deg, #007FFF 0%, #0077C8 55%, #003459 100%)` | 온보딩, 빈 화면 히어로, 로그인 배경, 앱 아이콘. 텍스트 배경으로는 쓰지 않는다 |

### 2.3 시맨틱 토큰: 다크 테마
블루블랙 계열로, 라이트 테마의 블루 정체성을 유지한다.
| 토큰 | 값 |
|---|---|
| `bg.canvas` | `#0B1622` |
| `bg.subtle` | `#102131` |
| `bg.muted` | `#16293B` |
| `bg.rail` | `#071019` |
| `bg.sidebar` | `blue-950 #00243F` |
| `bg.sidebar-active` | `blue-600 #0077C8` + 흰 막대 |
| `bg.mention` | `rgba(0,119,200,0.18)` |
| `text.primary` | `#E3EAF2` |
| `text.secondary` | `#9DB0C4` |
| `text.tertiary` | `#7F94AA` |
| `text.link` | `blue-300 #70B4E3` |
| `text.brand` | `blue-300 #70B4E3`. CI 블루 `#0077C8`은 다크 배경에서 대비가 부족하다(아래 금지 조합). 2026-12-08 대비 자동 검사에서 발견해 추가했다 |
| `text.sidebar` / `-muted` | `#C9DDEE` / `#8FB0CC` |
| `border.default` | `#1F3549` |
| `text.danger` | `#EF6B6F` (canvas 6.08, subtle 5.45, muted 4.95, highlight 4.80) |
| `bg.broadcast` / `text.broadcast` | `#2E2A14` / `#F0C674` (8.94) |
| `border.selected` | `blue-300` (8.10) |
| `status.away` | `ink-300` (dark sidebar 6.51) |
| 그림자 | 없음 (`shadow-*` = none). 층은 `border.default`와 밝은 면으로 나눈다. 루트에 `color-scheme: dark` (스크롤바·폼 컨트롤) |
| `bg.highlight` | `#2E2A14` (어두운 amber. 라이트 `amber-50`을 그대로 쓰면 밝은 글자가 보이지 않는다, 2026-12-08 추가) |
| `code.keyword` / `string` / `number` / `function` / `type` / `comment` | `#D4A6F0` / `#9FD39F` / `#F0A878` / `blue-300` / `#7FD1C7` / `#7F94AA` |
| `action.primary` | `blue-600 #0077C8` + 흰 텍스트 (라이트와 같은 조합) |

### 2.4 대비 검증 (WCAG 2.x, 계산값)
| 조합 | 대비 | 판정 |
|---|---|---|
| `text.primary` / `bg.canvas` (#181B31 / #FFF) | 16.94 | AAA |
| `text.secondary` / `bg.canvas` (#4A5070 / #FFF) | 7.86 | AAA |
| `text.secondary` / `bg.subtle` (#4A5070 / #F4F5F0) | 7.17 | AAA |
| `text.tertiary` / `bg.canvas` (#62688A / #FFF) | 5.43 | AA |
| `text.tertiary` / `bg.subtle` (#62688A / #F4F5F0) | 4.96 | AA |
| `text.tertiary` / `bg.mention` (#62688A / #EBF4FB) | 4.88 | AA |
| `text.link` / `bg.canvas` (#005FA0 / #FFF) | 6.68 | AA |
| `text.link` / `bg.subtle` (#005FA0 / #F4F5F0) | 6.10 | AA |
| 멘션 칩 (#005FA0 / #EBF4FB) | 6.00 | AA |
| `text.brand` / `bg.canvas` (#0077C8 / #FFF) | 4.70 | AA |
| 흰 텍스트 / `action.primary` (#FFF / #0077C8) | 4.70 | AA |
| 흰 텍스트 / 버튼 hover (#FFF / #005FA0) | 6.68 | AA |
| 흰 텍스트 / `badge.mention` (#FFF / #D93A3F) | 4.54 | AA |
| 흰 텍스트 / `action.danger-hover` (#FFF / #B42D32) | 6.25 | AA |
| 흰 텍스트 / `badge.count` (#FFF / #4A5070) | 7.86 | AAA |
| `text.danger` / canvas·subtle·muted·highlight·mention (#B42D32) | 6.25 · 5.70 · 5.97 · 5.79 · 5.61 | AA |
| 다크 `text.danger` / canvas·subtle·muted·highlight (#EF6B6F) | 6.08 · 5.45 · 4.95 · 4.80 | AA |
| `border.strong` / canvas·subtle (#62688A) | 5.43 · 4.96 | 비텍스트 3:1 충족 |
| `@channel` 칩 다크 (#F0C674 / #2E2A14) | 8.94 | AAA |
| 나를 멘션한 칩 (#FFF / #0077C8) | 4.70 | AA |
| `border.selected` / canvas (라이트 #0077C8 · 다크 #70B4E3) | 4.70 · 8.10 | 비텍스트 3:1 충족 |
| `status.away` / canvas·sidebar (#8A90AD) · 다크 sidebar (#A0A5BE) | 3.15 · 4.08 · 6.51 | 비텍스트 3:1 충족 |
| `@channel` 칩 (#7A5200 / #FDF6E3) | 6.42 | AA |
| `text.sidebar` / `bg.sidebar` (#C9DDEE / #003459) | 9.21 | AAA |
| `text.sidebar-muted` / `bg.sidebar` (#8FB0CC / #003459) | 5.66 | AA |
| 흰 굵은 글씨 / `bg.sidebar` (#FFF / #003459) | 12.84 | AAA |
| 흰 텍스트 / `bg.sidebar-active` (#FFF / #0077C8) | 4.70 | AA |
| `status.online` / `bg.sidebar` (#1E9E6A / #003459) | 3.76 | 비텍스트 3:1 충족 |
| 다크 `text.primary` / `bg.canvas` (#E3EAF2 / #0B1622) | 15.03 | AAA |
| 다크 `text.secondary` / `bg.canvas` (#9DB0C4 / #0B1622) | 8.19 | AAA |
| 다크 `text.tertiary` / `bg.canvas` (#7F94AA / #0B1622) | 5.83 | AA |
| 다크 `text.tertiary` / `bg.muted` (#7F94AA / #16293B) | 4.75 | AA |
| 다크 `text.link` / `bg.canvas` (#70B4E3 / #0B1622) | 8.10 | AAA |
| 다크 `text.brand` / `bg.canvas` (#70B4E3 / #0B1622) | 8.10 | AAA |
| 다크 `text.sidebar` / `bg.sidebar` (#C9DDEE / #00243F) | 11.37 | AAA |
| 다크 `status.online` / `bg.sidebar` (#1E9E6A / #00243F) | 4.65 | 비텍스트 3:1 충족 |
| 흰 텍스트 / `bg.tooltip` (#FFF / #181B31) | 16.94 | AAA |
| 흰 텍스트 / `bg.lightbox` (#FFF / #0F1120, FILE-02) | 18.73 | AAA |
| `text.sidebar` · `text.sidebar-muted` / `bg.rail` (사이드바 배너·검색창) · `text.sidebar-muted` / `bg.sidebar` (배너 테두리) | 라이트 11.37 · 6.99 · 5.66 / 다크 13.73 · 8.43 · 6.99 | AAA · AA · 비텍스트 3:1 충족 |
| `text.primary` · `text.secondary` / `bg.mention` 라이트 (info 배너, NOTI-04) | 15.21 · 7.06 | AAA · AAA |
| `text.link` / `bg.highlight` (검색 강조 위 링크) · 다크 (#70B4E3 / #2E2A14) | 6.19 · 6.40 | AA |
| `text.primary` / `bg.highlight` (#181B31 / #FDF6E3) · 다크 (#E3EAF2 / #2E2A14) | 15.70 · 11.88 | AAA |
| `text.tertiary` / 다크 `bg.highlight` (#7F94AA / #2E2A14) | 4.61 | AA |
| 구문 강조 / `bg.subtle` 라이트 (keyword·string·number·function·type·comment) | 5.81 · 5.67 · 5.48 · 6.10 · 4.92 · 4.96 | AA |
| 구문 강조 / `bg.subtle` 다크 (#102131) | 8.19 · 9.57 · 8.24 · 7.26 · 9.23 · 5.23 | AA 이상 |

**사용 금지 조합** (계산 결과 기준 미달)
| 조합 | 대비 | 대신 쓸 것 |
|---|---|---|
| CI 블루 `#0077C8` 작은 텍스트 / `#F4F5F0` | 4.29 | 텍스트 링크는 항상 `blue-700 #005FA0`. CI 블루 텍스트는 흰 배경 위에서만 쓴다 |
| CI 블루 `#0077C8` 텍스트 / 다크 `bg.canvas` `#0B1622` | 3.88 | 다크 테마의 `text.brand`는 `blue-300 #70B4E3` |
| `#007FFF` 텍스트 / 흰 배경 | 3.83 | bright blue는 포커스 링, 그라데이션, 아이콘에만 |
| 흰 텍스트 / `#1A86CF`(blue-500) 이하 | 3.92 이하 | 버튼 배경은 `blue-600` 이상 |
| `bg.sidebar-active` / `bg.sidebar` 색 차이만으로 구분 | 2.73 | 흰 막대 3px + 흰 굵은 글씨를 함께 쓴다 |
| 사이트 본문 회색 `#737373` | 4.74 | 그대로 쓰지 않고 Ink 계열 회색으로 통일 |
| `action.danger`(#D93A3F)를 글자로 쓰기 / `bg.subtle`·`bg.highlight` | 4.15 · 4.21 | 글자는 `text.danger`(#B42D32)를 쓴다 |
| 레일 비활성 아이콘을 `opacity .8`로 흐리기 | 이니셜 3.96 | 흐리게 하지 않는다. 활성은 흰 테두리 + 왼쪽 막대로 구분 |

> CI에서 `packages/config/tokens`의 모든 텍스트·배경 쌍 대비를 계산하는 스크립트를 돌린다. 4.5 미만이면 빌드를 실패시킨다.

---

## 3. 타이포그래피

### 3.1 글꼴
| 역할 | 글꼴 | 비고 |
|---|---|---|
| UI / 본문 | **Pretendard Variable** | SIL OFL 1.1. 사이트와 같은 글꼴. 한글과 라틴 글자의 균형이 좋다 |
| 코드 | **JetBrains Mono**, 한글은 **D2Coding**으로 폴백 | 둘 다 OFL. 코드블록, 인라인 코드 (MSG-02) |
| 이모지 | 시스템 이모지 폰트 | `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"` |

```css
--font-sans: "Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont,
             system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
--font-mono: "JetBrains Mono", D2Coding, ui-monospace, Menlo, Consolas, monospace;
```
- **글꼴 파일은 직접 호스팅한다**(`apps/web/public/fonts`). CDN을 쓰지 않는 이유는 사내망과 데스크톱 오프라인 환경에서도 같은 글꼴을 보장하기 위해서다.
  - 현황(2026-12-09, UX 단계): **Pretendard Variable을 직접 호스팅한다.** 출처는 npm `pretendard@1.3.9`(무결성 sha512 확인, GitHub `orioncactus/pretendard`)의 `dist/web/variable/` → `apps/web/public/fonts/pretendard/`(`pretendardvariable-dynamic-subset.css` + `woff2-dynamic-subset/` 92조각, 약 3.1MB). 라이선스 SIL OFL 1.1 원문은 같은 폴더 `LICENSE.txt`. 파일은 손으로 고치지 않는다(prettier 제외).
  - `index.html`이 CSS를 `<link href="/fonts/pretendard/…">`로 불러온다. 빌드할 때 Vite가 `base`(`WEAVE_PUBLIC_BASE_PATH`)를 앞에 붙이고(예 `/code/ports/5180/fonts/…`), CSS 안의 글꼴 주소는 CSS 파일 기준 상대 경로(`./woff2-dynamic-subset/…`)라 하위 경로 서빙에서도 그대로 동작한다. CSP `font-src 'self'`, `style-src 'self'`로 충분하다(외부 origin 없음).
  - 미리 받기(preload)는 가장 자주 쓰는 두 조각만: `[91]`(라틴 기본 + 빈도 최상위 한글)과 `[90]`(그다음 빈도 한글), 합계 약 59KB. 나머지는 화면에 나온 글자에 맞춰 브라우저가 받는다.
  - JetBrains Mono·D2Coding(코드)은 아직 넣지 않았다 → 시스템 고정폭 글꼴로 대체(`--font-mono` 폴백). 설계서 PDF는 `tools/docs-pdf`가 Pretendard를 따로 쓴다.
- 다이나믹 서브셋(`pretendard-dynamic-subset`)을 써서 첫 로딩 용량을 줄인다. `font-display: swap`(패키지 CSS에 들어 있다).
- 한글 본문은 `word-break: keep-all`(단어 단위 줄바꿈)로 한다. 앱 전체(`body`)는 `overflow-wrap: break-word`라 탭·버튼·뱃지 이름이 단어 중간에서 끊기지 않는다. URL·파일 이름처럼 긴 문자열이 들어가는 메시지 본문(렌더러)·작성기·검색 결과 본문만 `overflow-wrap: anywhere`. 탭 목록은 줄바꿈 대신 가로 스크롤(UX-04)
- 문구와 언어(UX-07): 모든 화면 문구는 `ko.json`·`en.json` 키다(같은 키를 모두 가진다, `locales.test.ts`). 영어는 한국어보다 길어지므로 버튼·탭·뱃지는 고정 폭을 두지 않고 위 줄바꿈 규칙을 따른다. 수가 들어가는 문구는 **복수형 키**로 쓴다: 영어 `키_one`("{count} mention")·`키_other`("{count} mentions"), 한국어는 `키_other` 하나("멘션 {count}개"). 복수형 키와 같은 이름의 일반 키를 함께 두지 않는다

### 3.2 타입 스케일 (앱)
| 토큰 | 크기 / 행간 | 굵기 | 자간 | 용도 |
|---|---|---|---|---|
| `display` | 40 / 1.2 | 900 | -0.4px | 온보딩, 로그인 헤드라인 (사이트의 Black 톤) |
| `title-lg` | 24 / 1.3 | 700 | -0.2px | 모달 제목, 설정 섹션 |
| `title` | 18 / 1.35 | 700 | -0.1px | 채널 헤더 이름, 패널 제목 |
| `body-strong` | 15 / 1.47 | 700 | 0 | 작성자 이름, 안 읽은 채널 |
| **`body`** | **15 / 1.47** | **400** | 0 | **메시지 본문 (기본)** |
| `body-sm` | 14 / 1.43 | 400·500 | 0 | 사이드바 항목, 메뉴, 입력 필드 |
| `caption` | 12 / 1.33 | 500 | 0 | 시간, 뱃지, 날짜 구분선, 툴팁 |
| `overline` | 12 / 1.33 | 600 | 0.4px, 대문자 | 사이드바 섹션 제목(영문일 때) |
| `code` | 13 / 1.5 | 400 | 0 | 인라인 코드, 코드블록 |

- 메시지 본문의 굵게(`*굵게*`)는 700, 작성자 이름은 700, 사이드바 기본 항목은 400이고 안 읽은 항목은 700이다. 굵기 차이로 안 읽음 상태를 구분한다(CH-08).
- 사용자 설정 "글자 크기"(작게 14 / 기본 15 / 크게 17)는 `--font-scale` 변수 하나로 조절한다.

---

## 4. 레이아웃 / 간격 / 모양

### 4.1 간격
4px 기반. `space-0.5=2, 1=4, 2=8, 3=12, 4=16, 5=20, 6=24, 8=32, 10=40, 12=48`

### 4.2 앱 셸 치수
```
┌──────┬───────────────┬────────────────────────────────┬──────────────────┐
│ Rail │ Sidebar        │ Header 56                      │ Right panel      │
│ 68   │ 260 (220~400   ├────────────────────────────────┤ 400 (320~560     │
│      │  드래그 조절)   │ Message list                   │  드래그 조절)     │
│ blue │ blue-900       │ 좌우 패딩 20, 메시지 세로 패딩 6 │ bg.canvas        │
│ -950 │ (#003459)      ├────────────────────────────────┤ 헤더는 bg.subtle │
│      │                │ Composer (최소 높이 88, 최대 50vh)│                  │
└──────┴───────────────┴────────────────────────────────┴──────────────────┘
상단 바 44: 뒤로/앞으로, 전역 검색창(최대 640, 가운데 정렬), 도움말, 내 아바타
```
- **중단점(UX-04): 768px 미만**(`(max-width: 767.98px)`, Tailwind `max-md:`와 같다. 상수 `NARROW_QUERY`, `packages/ui` `useMediaQuery`). 이 너비에서는
  - 레일과 사이드바를 합쳐 **왼쪽 드로어**(328px = 68 + 260, 나머지는 `bg-rail/60` 배경)로 연다. 상단 바 왼쪽 햄버거 버튼(`aria-expanded`)으로 열고, Esc·배경 누르기·사이드바 머리글의 닫기 버튼으로 닫는다. 대화방을 고르거나(주소가 바뀜) 드로어에서 대화상자를 열면 닫는다
  - 우측 패널(스레드)은 **전체 화면 시트**다. 머리글 왼쪽에 뒤로 버튼(닫기 X 대신), Esc로도 닫는다. 프로필은 팝오버, 채널 정보는 모달, 검색 필터는 줄바꿈되는 칩 + 팝오버라 따로 바꾸지 않는다
  - 두 오버레이 모두 `useModalLayer`(`packages/ui`)를 쓴다: 뒤 화면 `inert`(낭독 영역 `role=status/alert`는 남김), Tab 포커스 가두기, IME 조합 중 Esc 무시, 닫으면 연 요소로 포커스 복귀
  - 앱 높이는 `h-app` = `var(--app-height, 100dvh)`. `--app-height`는 `visualViewport` 높이(핀치 확대 중 제외)라 모바일 키보드가 올라와도 작성기가 보인다. viewport 메타 `interactive-widget=resizes-content`
  - 관리 화면 멤버 표는 표 영역 안에서 가로로 스크롤한다(최소 640px, 영역은 Tab으로 포커스 가능). 모달은 원래대로 `calc(100vw - 32px)`
- 메시지 본문 최대 폭: 제한하지 않는다. 다만 이미지와 파일 카드는 최대 480px.

### 4.3 모서리
| 토큰 | 값 | 대상 |
|---|---|---|
| `radius-sm` | 4px | 인라인 코드, 체크박스, 멘션 칩 |
| `radius-md` | 8px | 버튼, 입력 필드, 사이드바 항목, 리액션 칩, 메시지 툴바 |
| `radius-lg` | 12px | 메뉴, 팝오버, 이미지 썸네일, 파일 카드, 입력창 |
| `radius-xl` | **20px** | 모달, 온보딩 카드 (사이트의 카드 모서리) |
| `radius-full` | 9999px | 아바타, 뱃지, 토글, pill 탭 (사이트의 활성 pill) |
| 워크스페이스 아이콘 | 12px (활성일 때 흰 테두리 2px) | 레일 |

### 4.4 그림자 (라이트)
| 토큰 | 값 | 대상 |
|---|---|---|
| `shadow-sm` | `0 1px 2px rgba(24,27,49,.06)` | 메시지 툴바 (토큰 `--shadow-sm`, Tailwind `shadow-sm`. 다크는 none) |
| `shadow-md` | `0 4px 12px rgba(24,27,49,.10)` | 메뉴, 팝오버, 자동완성 |
| `shadow-lg` | `0 12px 32px rgba(24,27,49,.16)` | 모달, 라이트박스 |
> 그림자 색은 검정이 아니라 ink-900 기반이라 화면이 덜 탁해 보인다. 다크 테마에서는 그림자 대신 `border.default`와 한 단계 밝은 면으로 층을 구분한다.

### 4.5 모션
| 토큰 | 값 | 용도 |
|---|---|---|
| `duration-fast` | 120ms | 호버, 툴바 표시 |
| `duration-base` | 200ms | 패널 열기·닫기, 메뉴 |
| `duration-slow` | 320ms | 모달, 온보딩 |
| `ease-standard` | `cubic-bezier(.2,0,0,1)` | |
| 점프 강조 | `bg.highlight`가 2초 동안 유지된 뒤 1초에 걸쳐 사라짐(배경 겹의 투명도 전환이라 `prefers-reduced-motion`에서도 그대로 둔다) | MSG-09 |
- OS의 `prefers-reduced-motion`이 켜져 있으면 이동 애니메이션은 없애고 투명도만 바꾼다. GIF도 정지 상태로 둔다(FILE-02).

### 4.6 아이콘
- **Lucide** (ISC 라이선스). 선 두께 1.75, 크기 16/20/24.
- 아이콘만 있는 버튼은 반드시 `aria-label`과 툴팁을 단다.
- 채널 접두 기호: 공개 `#`(Lucide `hash`), 비공개 `lock`, 보관됨 `archive`.

---

## 5. 핵심 컴포넌트

> 구현은 `packages/ui`에 둔다. Radix UI 기본 요소에 Tailwind 토큰을 입힌다. 모든 컴포넌트는 라이트·다크 테마, 키보드 조작, 포커스 링을 지원한다.

### 5.1 기본 요소
| 컴포넌트 | 변형 / 크기 | 상태 | 비고 |
|---|---|---|---|
| **Button** | `primary`(blue-600), `secondary`(흰 배경 + border.strong), `ghost`, `danger` · `sm 28`, `md 36`, `lg 44` | hover / active / focus / disabled / loading(스피너, 라벨 유지) | `radius-md`. `lg`는 온보딩 전용으로 `radius-full` pill |
| **IconButton** | `ghost`, `subtle` · 28 / 32 | 같음 + `pressed`(토글) | 툴팁 필수 |
| **Input / Textarea** | `md 36` · 앞뒤 아이콘 | focus(테두리 blue-600 + 포커스 링) / error(red-600 + 메시지) / disabled | 라벨은 위, 도움말과 오류는 아래 |
| **Select / Combobox** | 단일 / 다중(칩) | | 멤버 추가, 필터 (SRCH-02) |
| **Checkbox / Radio / Switch** | | | 알림 설정 (NOTI-03) |
| **Avatar** | 20 / 24 / 32 / 36 / 72 / 192 · 원형 | 이미지 / 이니셜(배경은 사용자 ID로 6색 중 결정). 이니셜은 장식이라 글자 노드가 아니라 CSS `::before`(`data-initials`)로 그리고 `aria-hidden`(이름은 옆 글자나 버튼 이름이 읽는다. 선택·복사·낭독에 이니셜이 섞이지 않는다) | 6색: ink-500, blue-600, pine-500, `#8E5BB8`, `#B5502F`, `#627525` (흰 이니셜 대비 5.43 / 4.70 / 5.39 / 4.84 / 5.06 / 5.13, 모두 AA) |
| **PresenceDot** | 8 / 10 / 12 | online(채움) / away(테두리만) / dnd(달) / offline(숨김) | 아바타 우하단, 배경색 테두리 2px. 사이드바 DM 링크 안에서는 장식(이름이 상태에 따라 바뀌지 않게), 프로필 카드에서 문구로 읽는다. dnd는 NOTI-05(M3). 자리 비움 원의 안쪽과 테두리는 놓인 면(canvas·sidebar·rail) 색이라 어느 면에서도 빈 원으로 보인다 |
| **Badge** | `mention`(red), `count`(ink-600), `dot` | 99+ 표시 (NOTI-01) | `radius-full`, `caption` 700. 보이는 숫자는 `aria-hidden`이고 문구("멘션 3개")를 sr-only로 읽는다. 바깥 링크 이름에 이미 있으면 문구를 생략한다. 개수를 모르는 안 읽음(DM)은 `dot`. **관리 화면 역할·상태 라벨**(ADM-01·02): 관리자·소유자는 `radius-full` + `bg.mention` + `text.link` `caption` 700(대비 라이트 6.00 / 다크 6.78), 비활성화됨·나감은 `border.strong` 1px 테두리 + `text.secondary` `caption` 600(테두리 대비 3:1 이상), 일반 멤버·활성은 라벨 없이 본문 글자. 지금은 `MembersPanel.tsx` 안의 span이다 — 두 번째 쓰는 곳이 생기면 Badge `label` 변형으로 옮긴다 |
| **Tooltip** | | 지연 400ms | ink-900 배경, 흰 `caption` |
| **Popover** | | Esc·바깥 클릭으로 닫힘, 포커스 복귀 | `radius-lg`, `shadow-md` (이모지 선택기, 프로필 카드) |
| **Menu / ContextMenu** | | 키보드 이동, 단축키 표시 | `radius-lg`, `shadow-md` |
| **Modal / Dialog** | `sm 440`, `md 560`, `lg 720` | | `radius-xl`(20px), 위험 동작은 확인 다이얼로그 (UX-03). 관리 화면(ADM): 멤버 비활성화 확인(`danger` 버튼), 소유권 이전(대상 선택 + 비밀번호 재확인, 틀리면 입력란 `aria-invalid` + 오류 문구를 한 번만 알리고 창은 열린 채), slug 변경 확인, 워크스페이스 나가기(소유자는 처음부터 "소유권을 먼저 넘기세요" 안내 + [멤버 관리로 이동]만). 닫으면 포커스를 연 요소(메뉴에서 열었으면 그 행의 메뉴 버튼)로 되돌린다 |
| **Toast** | `info`, `success`, `error` | 5초 후 자동으로 닫힘, [실행 취소] 액션 | 화면 좌하단 |
| **Banner** | `info`(blue-50), `warning`(amber-50), `offline`(ink-900) · 면 `canvas`(기본) / `sidebar`(레일 색 면 + `text.sidebar` 글자 + `text.sidebar-muted` 1px 테두리: 다크의 반투명 `bg.mention`은 사이드바와 구분되지 않는다) | 닫기(선택), 동작 버튼 줄 | "연결 중…" (RT-04), 알림 권한 요청 (NOTI-04, 사이드바 맨 위. 닫으면 이 기기에서 다시 보이지 않는다), 검색어 안내 (SRCH-02 warning). 데스크톱·딥링크(M4, 앱 상단 띠 `rounded-none` `text-xs`): 업데이트 준비(`info` + 내려받기 아이콘 + [다시 시작하여 업데이트], 실패하면 [다시 시도] + `text.danger` 문구, DESK-04) · 웹 메시지 링크로 처음 들어왔을 때 "데스크톱 앱에서 열기" 제안(`info` + 모니터 아이콘 + secondary 버튼, 닫으면 이 기기에서 다시 보이지 않는다, DESK-05) · 딥링크를 열 수 없음(`warning` + 경고 아이콘, 닫기, DESK-05). 아이콘 + 문구로 알리고 색만으로 구분하지 않는다. `live`면 `role="status"` |
| **Tabs** | `underline`, `pill` | | 검색 결과 탭, Activity 필터, 채널 상세(정보·파일), 관리 화면(멤버·설정, `?tab=members\|settings`), 설정 대화상자(프로필·알림·**데스크톱 앱**·보안). "데스크톱 앱" 탭은 데스크톱 앱에서만 보이고, 셸 메뉴 "설정…"이 이 탭으로 연다(DESK-06) |
| **Table** | – | – | **보류(2026-12-09 ADM 디자인 검토)**: 쓰는 곳이 관리 화면 멤버 목록 하나뿐이라 지금은 기능 안의 네이티브 `<table>`(`th scope="col"`, 이름 칸 `th scope="row"`, 동작 칸 sr-only 머리글). 두 번째 목록(초대 목록, 감사 로그 등)이 생기면 `ui-component` 스킬로 만든다: 머리글 `bg.subtle`, 행 구분 `border.default`, 행 머리글, 검색·필터 결과 수 낭독(live) |
| **Skeleton** | 메시지 / 사이드바 항목 | | 로딩 상태 (UX-01) |
| **EmptyState** | 일러스트 + 제목 + 설명 + CTA | | `brand.gradient`는 일러스트 배경에만 (UX-02) |

### 5.2 메신저 전용
| 컴포넌트 | 구성 | 관련 ID |
|---|---|---|
| **WorkspaceRail** | 맨 위에 회사 심볼(흰색 28px, §0.3) · 워크스페이스 아이콘 40, 활성은 흰 테두리와 왼쪽 막대 4px, 안 읽음 점과 멘션 뱃지, `+` 추가 | WS-02 |
| **SidebarItem** | 아이콘(#, 자물쇠, 아바타+프레즌스) · 이름 · 상태 이모지 · 임시 저장 ✏️ · 뱃지 · 높이 28 | CH-08 |
| ↳ 상태 | default(`text.sidebar` 400) / **unread**(흰색 700) / active(`bg.sidebar-active` CI 블루 + 왼쪽 흰 막대 3px, 흰색 700) / muted(`text.sidebar-muted` + 종 꺼짐 아이콘, 안 읽음이어도 굵게 표시하지 않음. 단 **멘션이 있으면 굵게** + 멘션 뱃지, 03 CH-08) / hover. 안 읽음은 굵기와 함께 sr-only "안 읽음"을 붙인다. 현재 항목 위 뱃지는 흰 1px 윤곽 | |
| **SidebarSection** | 접기 셰브론, 섹션 제목, `+` 버튼 | CH-08 |
| **ChannelHeader** | 채널 이름(`title`) + 셰브론 · 주제(`text.secondary`, 한 줄 말줄임) · 멤버 아바타 묶음 + 수 · 상세 버튼 | CH-02 |
| **MessageItem** | 아바타 36 · 이름(`body-strong`) · 상태 이모지 · 시간(`caption` tertiary) · 본문 · 첨부 · 리액션 · 스레드 요약 | MSG-08 |
| ↳ 묶인 메시지 | 아바타 자리에 호버 시간만 표시. 세로 패딩 2 | MSG-08 |
| ↳ 상태 | hover(`bg.muted` + 툴바) / mention(`bg.mention` + 왼쪽 막대) / pending(**본문만** 투명도 .6 + 보이는 caption "전송 중…") / failed(`text.danger` + 경고 아이콘 + [재전송][삭제]) / highlighted(`bg.highlight`) / deleted placeholder(tertiary, 기울임) / edited("(편집됨)" caption) | MSG-01, 03, 05, 06, 09 |
| **MessageToolbar** | 메시지 우상단에 떠 있는 바. 리액션 빠른 선택 3개 · 이모지 · 스레드 답장 · 링크 복사 · 더보기 | MSG-08 |
| **ReactionChip** | 이모지 + 수 · 높이 24 · `radius-md` · 내가 누름(`bg.mention` + blue-600 테두리) / 기본(`bg.subtle`) · `+` 추가 칩 | MSG-07 |
| **스레드 답글 표시** | "채널에도 보내기"로 채널 본문에 나온 답글 위: 답글 아이콘 + "스레드 답글:" + 루트 미리보기(밑줄). 누르면 그 스레드 패널을 연다 | THR-03 |
| **ThreadSummary** | 참여자 아바타 20 × 최대 5 · "답글 N개"(link 색 700) · "마지막 답글 N분 전" · 호버하면 "스레드 보기 →" | THR-02 |
| **MentionChip** | `@이름`: `bg.mention` + `text.link` 600 굵기, `radius-sm`. 나를 멘션한 칩은 blue-600 배경 + 흰 텍스트. 이름은 ID로 찾고, 못 찾으면 "@알 수 없는 사용자"(저장된 label은 쓰지 않는다) | MSG-03 |
| **ChannelLink** | `#채널명`: `<a href>`(링크 역할, 기준 경로 포함 주소. 일반 클릭은 앱 안에서 이동, 수정 키·가운데 버튼은 새 탭) + 링크 색 + 기본 밑줄. 권한이 없거나 찾지 못하면 tertiary + 자물쇠(aria-hidden) + "비공개 채널". 저장된 이름(label)은 보여주지 않는다(보안) | MSG-04 |
| **Composer** | 서식 툴바(`bg.subtle`) · 에디터 · 첨부 미리보기 줄 · 하단 액션(📎, @, 😀, 서식 토글, 전송) · 글자 수 경고 · 입력 중 표시(아래 `caption`) | MSG-01, 02, 10, FILE-01, PRES-02 |
| ↳ 상태 | focus(테두리 ink-300 → ink-500) / dragover(점선 blue-600 + "여기에 놓아 업로드") / disabled(보관된 채널: "보관된 채널입니다" 안내) | CH-05 |
| **Autocomplete** | `@` 사람(아바타·이름·표시 이름·프레즌스), `#` 채널, `:` 이모지(두 글자부터), 최대 8개, 현재 항목은 `bg.mention` + 왼쪽 `bg.mention-bar` 3px 막대(색만으로 구분하지 않는다, 빠른 전환기도 같다). 열려 있는 동안 입력창에 `aria-autocomplete=list`·`aria-controls`, 항목이 있을 때만 `aria-activedescendant`, 결과 수("제안 N개")를 한 번 알린다. 결과 없음 문구는 목록 항목이 아니다. 대화방 멤버가 먼저, 멤버가 아니면 "멤버 아님" 표시. 포커스는 입력창에 남고(↑/↓/Enter/Tab/Esc), 입력창이 `aria-activedescendant`로 항목을 가리킨다 | MSG-03, 04 |
| **EmojiPicker** | 검색 + 최근 사용 + 그룹별 버튼 묶음(8열, roving tabindex). 검색창에서 ↓로 들어가 방향키로 이동(섹션을 넘으면 같은 열), 첫 줄에서 ↑ → 검색창. 버튼 이름은 한국어 이름. 대화상자 역할은 감싸는 팝오버가 맡는다. 고른 뒤 작성기면 포커스는 에디터로 | MSG-04, 07, PRES-03 |
| ↳ 데이터 | **렌더링용 맵**(단축 이름 → 글자, 빌드할 때 생성, 약 15KB gzip): 메시지 본문·리액션·상태·빠른 리액션이 바로 쓴다. **선택기용 데이터**(한국어 이름·태그·그룹, 600KB): 선택기를 열 때, `:` 뒤 두 글자일 때만 불러온다 | |
| **DateDivider** | 가운데 pill(`caption` 600, 흰 배경 + border), 스크롤하면 상단에 고정 | MSG-08 |
| **NewMessagesDivider** | red-600 1px 선 + 오른쪽 "새 메시지" 라벨 | MSG-08 |
| **JumpToLatest** | 하단 가운데 떠 있는 pill. "↓ 새 메시지 N개", blue-600 | MSG-09 |
| **FileCard** | 형식 아이콘 40 · 파일명(말줄임) · 크기 · 다운로드 · 업로드 진행 막대(blue-600) · 취소 · 최대 폭 480(§4.2) | FILE-01, 03 |
| ↳ 상태 | 업로드 중(하단 4px 진행 막대 `role="progressbar"` + "업로드 중" 문구) / 처리 중("처리 중…") / 실패(`text.danger` 테두리 + "업로드 실패: 이유") / 미리보기 가능(PDF·동영상: 이름이 링크 색 + 밑줄 버튼) / 다운로드(아이콘 링크, 이름 "다운로드: 파일명"). 진행 막대 전환은 `motion-reduce`에서 끈다 | |
| **ImageGrid / Lightbox** | 1장(최대 360), 2~4장 격자, 5장 이상은 "+N" · 라이트박스는 ink-950 92% 배경 | FILE-02 |
| ↳ 규칙 | 크기(width/height)를 알면 그 비율로 자리를 먼저 잡는다(불러온 뒤 튀지 않게). 1장은 `object-contain`, 격자는 정사각 `object-cover`, 마지막 칸 "+N"은 `bg.lightbox` 70% + 흰 글자, 버튼 이름 "(파일명) 외 이미지 N장 더 보기". 처리 중이면 `bg.subtle` 자리 + "처리 중…". **GIF**: 기본 재생(원본), `prefers-reduced-motion`이면 정지 썸네일(설정을 바꾸면 바로 따른다, matchMedia 구독). 칸 왼쪽 아래 "GIF" 토글 버튼(재생/정지 아이콘, `aria-pressed`, 이름 "GIF 재생: 파일명") — 5초 넘게 움직이는 내용은 멈출 수 있어야 한다(WCAG 2.2.2). **라이트박스**: 확대는 화면에 맞춘 크기 × 1.5/2/3배의 실제 width/height(transform 아님)로, 넘치면 auto margin이 0이 되어 모든 가장자리에 스크롤로 닿는다. 확대하면 스크롤 영역(`tabIndex 0`, region "확대한 이미지…")으로 포커스가 가고 방향키는 스크롤, 이미지 넘기기는 PageUp/PageDown·버튼(확대하지 않았으면 ←/→도). 확대·축소 버튼 이름에 지금 배율("확대 (지금 150%)"), 바뀌면 polite로 알린다. 첫·마지막에서 이전/다음은 `aria-disabled`(포커스 유지), 넘기면 "파일명, 2 / 5"를 polite로. Esc 닫기, 닫으면 연 칸으로 포커스 복귀. z-40(위에 뜨는 확인 대화상자가 z-50). 흰 아이콘 버튼 + 흰 포커스 링, 호버 `bg.lightbox-hover` (`text.on-brand` / `bg.lightbox` 대비 검사) | |
| **DropOverlay** | 대화방 화면 전체·스레드 패널 전체(스레드 모아보기는 항목마다)가 드롭 영역이고, 놓은 파일은 그 영역 작성기의 업로드로 간다. 영역 안쪽 8px에 점선 2px `action.primary` + `bg.mention` 90% + "여기에 놓아 업로드"(`text.link` 600). 장식(`aria-hidden`) — 키보드 사용자는 📎 버튼. 영역 밖에 놓은 파일은 브라우저가 열지 않게 막는다 | FILE-01 |
| ↳ 업로드 알림 | 작성기마다 늘 있는 낭독 영역: 거절(크기·개수·빈 파일)은 `role=alert`(보이는 줄 + [닫기]), 완료·실패는 polite. 진행률은 읽지 않는다(막대의 `aria-valuenow`만). 실패 카드에 [다시 시도] | FILE-01 |
| **ProfileCard** | 아바타 192 · 이름 · 직함 · 상태 · 현지 시간 · [메시지 보내기] primary | PRES-04 |
| **QuickSwitcher** | 모달 `md`, 상단 검색 입력, 결과 그룹(최근, 채널, 사람), 키 힌트 푸터 | SRCH-03 |
| **SearchResultCard** | 대화방 · 작성자 · 시간 · 본문(검색어는 `bg.highlight` 표시) | SRCH-01 |
| ↳ 규칙 | 카드 전체가 원문 링크(`<a href>`, 기준 경로 포함, 수정 키는 새 탭). 강조는 `<mark>` + `bg.highlight` + 굵기 600(색만으로 구분하지 않는다), 평문(`contentText`)과 구간으로 그리며 HTML을 만들지 않는다(`@weave/editor` `HighlightedText`). 긴 본문은 첫 강조 앞뒤 240자. 스레드 답글이면 테두리 칩 "스레드 답글". 필터 칩은 `bg.mention` + `border.selected` + `text.link`, 누르면 뺀다 | |
| **SearchBar** | 레일 색 상단 띠(높이 40) 가운데 최대 560, 입력 높이 28(`radius-md`), 테두리 `text.sidebar-muted`(레일 위 3:1 이상), 배경 `bg.sidebar-hover`, 단축키 kbd는 `caption`(12px) + 1px 테두리. combobox 패턴: `role=combobox` + `aria-expanded`·`aria-controls`·`aria-activedescendant`. 비어 있을 때 누르면 최근 검색어 listbox(↓로 들어가 ↑/↓, Enter 검색, Delete 삭제, 마우스는 ✕), `from:@`·`in:#`·`in:@` 뒤에서는 Autocomplete | SRCH-01, 02, 05 |
| **ActivityItem** | 종류 아이콘 · 행위자 · 요약 · 대화방 · 시간 · 안 읽음 점 | NOTI-02 |
| **StatusPicker** | 이모지 · 텍스트 · 프리셋 목록 · 만료 선택 | PRES-03 |

### 5.3 메시지 렌더링 규칙 (MSG-02)
| 요소 | 스타일 |
|---|---|
| 인라인 코드 | `code` 13px, `bg.subtle`, `border.default`, `radius-sm`, 좌우 패딩 4, 색 `#B4234A` 대신 `text.primary` (색 남용 방지) |
| 코드블록 | `bg.subtle`, `radius-lg`, 패딩 12, 가로 스크롤, 우상단 복사 버튼, 구문 강조는 `code.*` 토큰(§2.2). lowlight 결과(hast)를 React 노드로 바꾸고 토큰 클래스만 입힌다(HTML 문자열 없음). 강조 모듈은 언어가 지정된 코드블록이 있을 때만 불러온다. `<pre>`는 `tabIndex=0`, `role="region"`, `aria-label="코드 (언어)"`로 키보드 가로 스크롤을 지원한다 |
| 인용 | 왼쪽 3px `ink-200` 막대 + `text.secondary` |
| 링크 | `text.link` + **기본 밑줄**(호버 시 굵은 밑줄). 외부 링크는 새 탭. 📝 **보정 (2026-12-08)**: "밑줄은 호버 시에만"이면 링크를 색만으로 구분하게 되어(06 §8) 기본 밑줄로 바꿨다 |
| 리스트 | 들여쓰기 20, 항목 간격 2 |
| `@channel`, `@here` | MentionChip과 같지만 amber 계열(`amber-50` 배경 + `#7A5200` 텍스트) |

---

## 6. 앱 아이콘 / 데스크톱

| 항목 | 규격 |
|---|---|
| 앱 아이콘 | 둥근 사각형(macOS 그리드: 1024 캔버스 안 824px 본체), 배경 CI 블루 `#0077C8` 단색(또는 `brand.gradient`), **회사 심볼 흰색**을 가운데에 놓는다. 심볼 폭은 **본체(824px) 폭의 56%**(약 461px)다. 캔버스 폭 기준이 아니다. SVG 원본 필요 (§0.3) |
| 뱃지 | 독과 작업표시줄 뱃지는 OS 기본 빨강을 쓴다 (DESK-02) |
| 트레이 아이콘 | 회사 심볼 단색 템플릿 이미지(macOS), 16/32px. 안 읽음이면 점을 추가. **§0.3 여백 규정의 예외**다. 메뉴바·트레이 칸이 16px이라 심볼 높이 50% 여백을 둘 수 없어서, 심볼을 칸에 거의 꽉 차게(16 중 14) 그린다 |
| 파비콘 | CI 블루 바탕 + 흰 심볼, 32/16px. 안 읽음이면 오른쪽 위에 red-600 점 |

> ⚠ **임시 아이콘 사용 중, 원본 수령 후 교체** (2026-12-09). 회사 심볼 원본 SVG가 아직 없어(D7) 데스크톱 앱·트레이 아이콘은 심볼 자리에 흰 고리를 그린 임시 아이콘이다(`apps/desktop/src/main/icons.ts`의 `drawSymbol()`). 원본이 `packages/ui/assets/brand/`에 없으면 배포 설치 파일 빌드는 실패한다. `--dir` 로컬 확인과 `WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`(경고 출력)만 예외다.

---

## 7. 토큰 구현

### 7.1 구조
```
packages/config/tokens/
├── primitives.json      # §2.1 팔레트, §3 글꼴, §4 간격·모서리·그림자·모션
├── semantic.light.json  # §2.2
├── semantic.dark.json   # §2.3
└── build.ts             # → CSS 변수 (apps/web), Tailwind preset, 대비 검사
```

### 7.2 CSS 변수 (발췌)
```css
:root {
  --color-ink-900: #181B31;  --color-blue-600: #0077C8;  --color-blue-700: #005FA0;
  --color-blue-bright: #007FFF; --color-sand-100: #F4F5F0; --color-pine-900: #184341;

  --bg-canvas: #FFFFFF;        --bg-subtle: var(--color-sand-100);
  --color-blue-900: #003459;  --color-blue-950: #00243F;
  --bg-rail: var(--color-blue-950);
  --bg-sidebar: var(--color-blue-900);  --bg-sidebar-active: var(--color-blue-600);
  --text-sidebar: #C9DDEE;  --text-sidebar-muted: #8FB0CC;
  --bg-mention: #EBF4FB;
  --text-primary: var(--color-ink-900); --text-secondary: #4A5070; --text-tertiary: #62688A;
  --text-link: var(--color-blue-700);
  --border-default: #E4E6EF;   --border-focus: var(--color-blue-bright);
  --action-primary: var(--color-blue-600);

  --font-sans: "Pretendard Variable", Pretendard, system-ui, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
  --radius-md: 8px; --radius-lg: 12px; --radius-xl: 20px;
}
[data-theme="dark"] {
  --bg-canvas: #0B1622; --bg-subtle: #102131; --bg-muted: #16293B; --bg-mention: rgba(0,119,200,.18);
  --bg-rail: #071019; --bg-sidebar: var(--color-blue-950);
  --text-primary: #E3EAF2; --text-secondary: #9DB0C4; --text-tertiary: #7F94AA;
  --text-link: #70B4E3; --border-default: #1F3549;
}
```

### 7.3 Tailwind 테마

> 📝 **보정**: Tailwind CSS v4는 JS preset 대신 CSS `@theme`으로 테마를 정의한다. 실제 구현은 `packages/config/tailwind/theme.css`이고, `--color-*: initial`로 기본 팔레트를 꺼서 primitive 색 클래스(`bg-blue-600`)가 아예 생성되지 않게 했다. 클래스 이름: `bg-canvas`, `bg-subtle`, `bg-sidebar`, `bg-primary`, `text-fg`, `text-fg-muted`, `text-fg-subtle`, `text-fg-link`, `text-fg-brand`, `border-line` 등. 아래는 v3 방식의 초기 설계로, 참고용으로만 남겨 둔다.

```ts
// (v3 방식 — 사용하지 않음)
export default {
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)', subtle: 'var(--bg-subtle)',
        sidebar: { DEFAULT: 'var(--bg-sidebar)', active: 'var(--bg-sidebar-active)' },
        mention: 'var(--bg-mention)',
        fg: { DEFAULT: 'var(--text-primary)', muted: 'var(--text-secondary)', subtle: 'var(--text-tertiary)', link: 'var(--text-link)' },
        primary: 'var(--action-primary)',
      },
      fontFamily: { sans: 'var(--font-sans)', mono: 'var(--font-mono)' },
      borderRadius: { md: 'var(--radius-md)', lg: 'var(--radius-lg)', xl: 'var(--radius-xl)' },
    },
  },
};
```
> 컴포넌트에는 primitive 색(`blue-600`, `ink-900`)을 직접 쓰지 않고 **시맨틱 토큰만** 쓴다. 그래야 테마를 바꾸거나 브랜드를 조정할 때 한 곳만 고치면 된다.

---

## 8. 접근성 체크리스트 (UX-06)
- [ ] 모든 텍스트와 배경 쌍이 4.5:1 이상(큰 텍스트는 3:1). CI에서 자동 검사 (§2.4)
- [ ] 상태를 색만으로 구분하지 않는다: 안 읽음은 굵기, 멘션은 막대와 뱃지, 프레즌스는 모양, 실패는 아이콘과 텍스트
- [ ] 포커스 링: `2px solid #007FFF` + `outline-offset 2px`. 사이드바(어두운 배경)에서는 흰 링
- [ ] 메시지 목록은 `role="log"`. 새 메시지가 오면 "OOO: 내용" 형식으로 읽힌다(설정으로 끌 수 있음)
  > 📝 **보정 (2026-12-08, MSG-09 가상 스크롤)**: 가상 스크롤은 스크롤할 때마다 행을 DOM에 넣으므로 목록 자체는 `aria-live="off"`로 두고, 목록 밖의 `aria-live="polite"` 알림 영역이 다른 사람의 새 메시지를 "이름: 내용"으로 읽는다
- [ ] 입력 중 표시("OOO님이 입력 중…")는 시각 정보로만 둔다(live region 아님): 자주 바뀌어 낭독을 방해한다
- [ ] 메시지 하나는 `role=article`(이름 = 작성자·시각). 스레드 패널 목록도 대화방과 같이 `aria-live=off` + 바깥 알림 영역, ↑/↓ 행 이동, Esc로 닫고 연 요소로 포커스 복귀
- [ ] 메시지 툴바는 메시지에 포커스가 가면 나타나고, `Tab`으로 들어갈 수 있다 (구현: 목록에 포커스 후 ↑/↓로 메시지 행 이동, 툴바는 `display:none`이 아닌 `visibility`로 숨겨 행 포커스 시 보이고, 툴바 안은 roving tabindex ←/→)
- [ ] 위험한 동작(채널 나가기·보관·멤버 내보내기·비공개 전환·메시지 삭제)은 확인 대화상자 (UX-03)
- [ ] 모달은 포커스를 안에 가두고, `Esc`로 닫히며, 닫으면 원래 위치로 포커스가 돌아온다
- [ ] 200%로 확대해도 가로 스크롤 없이 쓸 수 있다
- [x] 아바타 이니셜 6색의 흰 텍스트 대비 검증 완료 (§5.1, 최소 4.84)

> **UX 단계 점검 결과 (2026-12-09)**: 주요 화면을 axe-core(WCAG 2.1 A·AA)로 검사해 위반 0건(라이트·다크, 360px, 영어, 읽기 전용 DM, `tests/e2e/specs/ux-a11y.spec.ts`). 좁은 화면 오버레이의 포커스 가두기·복귀는 `useModalLayer`(§4.2). 위 항목 중 사람이 봐야 하는 것(실제 스크린리더 청취, 200% 확대, 모바일 기기 키보드)은 아직 확인하지 않았다 → 08 §4.2. 자동 검사로는 각 항목을 하나씩 증명하지 않으므로 체크박스는 그대로 둔다

---

## 9. 결정 사항

| # | 항목 | 결정 / 제안 | 상태 |
|---|---|---|---|
| D1 | **제품 이름** | **세아위브 (Sae-A Weave)**. 사내 전용이라 외부 상표 충돌 문제는 없는 것으로 본다 (§10) | ✅ 확정 (2026-12-08) |
| D2 | 회사 CI 사용 범위 | 사용 승인. §0.3 규정을 따른다 | ✅ 확정 (2026-12-08) |
| D3 | 사이드바 색 | **CI 블루 계열 딥 블루 `#003459`**. 현재 대화방은 CI 블루 `#0077C8`. "밝은 사이드바" 옵션은 Phase 2 | ✅ 확정 (2026-12-08) |
| D4 | Pine 그린(`#184341`)의 역할 | 일러스트에 한정. UI 상태 색, 그라데이션, 아이콘에는 쓰지 않는다 | 제안 |
| D5 | 기본 테마 | OS 설정을 따른다 (UX-05) | 제안 |
| D6 | 디자인 도구 | Figma 라이브러리에 같은 토큰 이름으로 등록 (Tokens Studio로 JSON 동기화) | 제안 |
| D7 | 로고 원본 | SVG/AI 원본을 브랜드 담당 부서에서 받는다 (§0.3). **임시 아이콘 사용 중, 원본 수령 후 교체**(데스크톱 앱·트레이, §6). 원본 없이는 데스크톱 배포 빌드가 실패한다 | 🔲 요청 필요 |

---

## 10. 제품 이름

### 10.1 확정: 세아위브 (Sae-A Weave) · 2026-12-08
실(thread)을 엮어 천을 짜듯, 대화(**thread**)를 엮어 팀을 만든다. 섬유 기업의 정체성, 메신저의 스레드 기능, 협업(Partnership)의 의미를 이름 하나에 담았다. **사내 전용**이라 외부 상표 문제는 없는 것으로 본다. 외부에 공개하게 되면 다시 검토한다.

| 용도 | 표기 |
|---|---|
| 한글 정식 명칭 | **세아위브** (붙여 쓴다) |
| 영문 정식 명칭 | **Sae-A Weave** |
| 짧은 이름 (앱 안, 알림 발신자) | **위브 / Weave** |
| 워드마크 | 회사 워드마크 `SAE-A` + `Weave` (Pretendard 700, CI 블루 `#0077C8`). 회사 로고 규정(§0.3)을 따른다 |
| 앱 이름 (OS 표시) | `세아위브` (macOS `CFBundleDisplayName` / Windows 시작 메뉴) |
| 웹 페이지 제목 | `채널명 - 세아위브` · 안 읽은 메시지가 있으면 `(3) 채널명 - 세아위브` |
| 이메일 발신자 | `세아위브 <no-reply@사내도메인>` |

### 10.2 코드 식별자
| 대상 | 값 |
|---|---|
| 저장소 / 루트 폴더 | `sae-a-weave` |
| 패키지 스코프 | `@weave/*` (예: `@weave/ui`, `@weave/shared`) |
| 딥링크 스킴 | `saeaweave://`. 짧은 `weave://`는 다른 앱과 겹칠 가능성이 있어 쓰지 않는다 |
| 데스크톱 앱 ID | `com.sae-a.weave` |
| 데스크톱 브리지 | `window.weaveDesktop` |
| 환경변수 접두어 | `WEAVE_` |

### 10.3 검토했던 다른 후보
Sae-A Share(슬로건에서 따옴, 일반명사라 구분이 어려움), 세아톡(직관적이지만 개성이 약함), Sae-A Knit(회사의 뿌리지만 뜻 전달이 약함), Loop(이미 있는 협업 제품과 충돌).
