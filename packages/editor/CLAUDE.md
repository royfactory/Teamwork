# packages/editor — Tiptap 확장과 메시지 렌더러

- `src/extensions/`: 멘션(`@user`, `@channel`, `@here`), 채널 링크(`#`), 이모지(`:`), 서식 단축키, 한글 IME 대응 Enter 처리
- `src/renderer/`: `content_json`(Tiptap JSON)을 React 노드로 바꾸는 **유일한** 렌더러. 웹, 데스크톱, 이메일 미리보기가 모두 이것을 쓴다

## 보안 규칙 (MSG-02)
- 렌더러는 **허용된 노드와 마크만** 출력한다(화이트리스트). 모르는 노드는 텍스트로 출력한다
- HTML 문자열을 만들지 않는다. `dangerouslySetInnerHTML`은 쓰지 않는다
- 링크는 `http:`, `https:`, `mailto:`만 허용한다. `target="_blank"`에는 `rel="noopener noreferrer"`를 붙인다
- 멘션과 채널은 **ID로** 렌더링하고, 이름은 렌더링할 때 조회한다(이름이 바뀌면 바로 반영, MSG-03)
- 문서 계약(허용 노드 화이트리스트 Zod 스키마)과 `content_text` 변환(`docToPlainText`)은 React에 의존하지 않도록 `@weave/shared/schemas/doc.ts`에 둔다. 서버도 같은 함수를 쓴다
- 작성기(`Composer`)는 Tiptap StarterKit에서 제목·구분선·밑줄을 끈다. 서식은 표준 Markdown 입력 규칙(`**굵게**`, `*기울임*`, `~~취소선~~`)

## 테스트
XSS 케이스(스크립트, `javascript:` 링크, 이벤트 핸들러 속성, 깨진 JSON)를 렌더러 단위 테스트에 반드시 넣는다.
