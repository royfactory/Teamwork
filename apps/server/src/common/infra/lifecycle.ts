/**
 * 프로세스 수명 상태 (09 §3). SIGTERM을 받으면 draining이 되어 readiness가 503을 돌려준다.
 * 로드밸런서가 이 인스턴스를 빼는 동안(WEAVE_SHUTDOWN_DRAIN_MS) 처리 중인 요청은 계속 끝낸다
 */
let draining = false;

export const lifecycle = {
  get draining() {
    return draining;
  },
  startDraining() {
    draining = true;
  },
  /** 테스트용 */
  reset() {
    draining = false;
  },
};
