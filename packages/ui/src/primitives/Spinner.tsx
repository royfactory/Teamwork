export function Spinner({ size = 16, label }: { size?: number; label?: string }) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
      style={{ width: size, height: size }}
    />
  );
}
