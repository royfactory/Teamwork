/** 06 §5.2 DateDivider: 가운데 pill. 상단 고정은 가상 목록이 맨 위 행 날짜를 띄워서 한다 */
export function DateDivider({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="my-2 flex items-center justify-center">
      <span className="absolute inset-x-0 top-1/2 h-px bg-line" aria-hidden />
      <span className="relative rounded-full border border-line bg-canvas px-3 py-0.5 text-xs font-semibold text-fg-muted">
        {label}
      </span>
    </div>
  );
}

/** 06 §5.2 NewMessagesDivider: 빨간 1px 선 + "새 메시지" */
export function NewMessagesDivider({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="my-1 flex items-center gap-2 px-5">
      <span className="h-px flex-1 bg-danger" aria-hidden />
      <span className="text-xs font-bold text-fg-danger">{label}</span>
    </div>
  );
}
