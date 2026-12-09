import { create } from 'zustand';

// 셸 상단 안내 한 줄 (ADM-02 비활성화됨, WS-06 나감 등). 같은 문구가 다시 와도 읽히도록 id를 올린다
interface ShellNotice {
  notice: { text: string; id: number } | null;
  show(text: string): void;
  clear(): void;
}

export const useShellNotice = create<ShellNotice>((set) => ({
  notice: null,
  show: (text) => set((s) => ({ notice: { text, id: (s.notice?.id ?? 0) + 1 } })),
  clear: () => set({ notice: null }),
}));
