// ADM-04 CSP(script-src 'self', eval 금지)에서 zod 4가 처음 검증할 때 `Function('')`로 eval 가능 여부를 떠보다
// CSP 위반 보고를 남긴다(잡아서 느린 경로로 가므로 동작은 같다). jitless로 그 시험 자체를 하지 않게 한다.
// 웹은 zod를 직접 의존하지 않으므로(@weave/shared 경유) zod가 읽는 전역 설정 객체에 값을 넣는다.
// zod는 이 객체가 이미 있으면 그대로 쓴다(`globalThis.__zod_globalConfig ??= {}`). 다른 모듈보다 먼저 import한다.
// 나중에 @weave/shared가 `configureZodForCsp()`를 내보내면 그것으로 바꾼다(보고 참고)
const g = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(g.__zod_globalConfig ??= {}).jitless = true;

export {};
