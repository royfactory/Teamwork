// MSG-01 작성기 자동 포커스가 사용자가 이미 옮긴 포커스(검색창 등)를 빼앗지 않게 한다 (SRCH-01·05)
/** 지금 포커스가 다른 입력란이나 대화상자 안에 있는가 (작성기 자동 포커스가 빼앗지 않게) */
export function focusInOtherField(active: Element | null = document.activeElement): boolean {
  return (
    !!active &&
    active !== document.body &&
    (active.matches('input, textarea, select, [role="combobox"], [contenteditable="true"]') ||
      !!active.closest('[role="dialog"], [role="alertdialog"]'))
  );
}
