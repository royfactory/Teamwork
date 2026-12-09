// FILE-01 (초기 청크에 업로드 코드를 끌어오지 않도록 따로 둔다)
/** 영역 밖에 떨어뜨린 파일을 브라우저가 열어 앱을 떠나지 않게 한다 */
export function preventWindowFileDrop(): () => void {
  const stop = (e: globalThis.DragEvent) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
  };
  window.addEventListener('dragover', stop);
  window.addEventListener('drop', stop);
  return () => {
    window.removeEventListener('dragover', stop);
    window.removeEventListener('drop', stop);
  };
}
