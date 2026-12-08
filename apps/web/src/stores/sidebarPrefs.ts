import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// CH-08 사이드바 표시 설정: 섹션 접기, 정렬. 이 브라우저에 유지한다 (localStorage)

export type SidebarSort = 'alpha' | 'recent';
export type SidebarSectionId = 'channels' | 'dms';

interface SidebarPrefs {
  sort: SidebarSort;
  collapsed: Partial<Record<SidebarSectionId, boolean>>;
  setSort(sort: SidebarSort): void;
  toggle(section: SidebarSectionId): void;
}

export const useSidebarPrefs = create<SidebarPrefs>()(
  persist(
    (set) => ({
      sort: 'alpha',
      collapsed: {},
      setSort: (sort) => set({ sort }),
      toggle: (section) =>
        set((s) => ({ collapsed: { ...s.collapsed, [section]: !s.collapsed[section] } })),
    }),
    {
      name: 'weave:sidebar',
      partialize: (s) => ({ sort: s.sort, collapsed: s.collapsed }),
    },
  ),
);
