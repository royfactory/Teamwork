---
name: doc-pdf
description: 세아위브 설계서(document/00~07)를 사용자가 읽는 PDF 한 권(document/pdf/세아위브-설계서.pdf)으로 만든다. 문서를 점검·정리한 뒤, 또는 "설계서 PDF", "문서 뽑아줘" 요청에 사용한다.
---

# 설계서 PDF 만들기

사용자는 Markdown이 아니라 **PDF 뷰어로** 설계서를 읽는다. PDF는 문서의 "읽는 판"이고, 원본은 계속 `document/*.md`다.

## 1. 만들기
```bash
export PATH=~/.local/bin:$PATH
pnpm docs:pdf          # = pnpm --filter @weave/docs-pdf build
```
- 결과: `document/pdf/세아위브-설계서.pdf` (덮어쓴다)
- 구성: 표지 → 진행 현황(문서 상태, 03 인수 조건 영역별 진행 막대) → 목차(클릭 이동) → `00-overview.md` → 01~07 각 장(새 페이지)
- 도구: `tools/docs-pdf/build.mjs` (markdown-it, Mermaid, Playwright Chromium, Pretendard 글꼴). 스타일은 `tools/docs-pdf/style.css`
- 브라우저가 없다고 나오면 한 번: `pnpm --filter @weave/e2e exec playwright install chromium`

## 2. 확인 (만든 뒤 반드시)
poppler가 없는 환경이라 PDF를 직접 이미지로 못 본다. 같은 HTML을 인쇄 모드로 캡처해서 본다:
```bash
cd tools/docs-pdf && node shot.mjs "$PWD/.out/design.html"   # .out/*.png 생성 (없으면 아래 스크립트로 만든다)
```
`.out/shot.mjs`는 `page.emulateMedia({media:'print'})` 후 표지·진행 현황·각 장 첫 화면·Mermaid·표를 캡처한다. 캡처를 Read로 열어 다음을 본다:
- 한글이 네모(□)나 다른 글꼴로 깨지지 않는지
- 표가 페이지를 넘지 않는지, 머리행이 반복되는지
- Mermaid 그림이 렌더링됐는지(코드 그대로 나오면 실패), 글씨가 읽을 만한 크기인지
- 체크박스(✅/⬜), 📝 보정 메모 강조, 문서 간 링크가 동작하는지

## 3. 문서 쪽에서 읽기 좋게 만드는 규칙
PDF가 안 읽히면 도구보다 **문서를 고친다**(doc-sync):
- 넓은 표(열 7개 이상)는 나누거나 세로로 바꾼다
- 큰 Mermaid 다이어그램은 영역별로 나눈다(한 그림에 테이블 10개 이하)
- 긴 코드 블록은 핵심만 두고 나머지는 경로로 안내한다
- 장마다 첫머리에 "이 장에서 알 수 있는 것" 2~3줄

## 4. 보고
PDF 경로, 페이지 수(대략), 이번 판에서 달라진 점(00-overview 변경 이력 요약), 캡처로 확인한 것과 문제.
