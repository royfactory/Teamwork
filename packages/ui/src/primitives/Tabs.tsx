import * as T from '@radix-ui/react-tabs';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '../cn.js';

/** 06 §5.1 Tabs (underline). 방향키로 탭 이동, Home/End (Radix) */
export const Tabs = T.Root;

export function TabsList({
  label,
  className,
  ...rest
}: ComponentPropsWithoutRef<typeof T.List> & { label: string }) {
  return (
    <T.List
      aria-label={label}
      // 좁은 화면·영어에서도 탭 이름을 끊지 않는다: 줄 대신 가로 스크롤. 밑줄은 안쪽 그림자(스크롤 영역에 잘리지 않게)
      className={cn(
        'flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--border-default)]',
        className,
      )}
      {...rest}
    />
  );
}

export function TabsTrigger({ className, ...rest }: ComponentPropsWithoutRef<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        'shrink-0 border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap font-semibold text-fg-muted transition-colors duration-[120ms] hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus data-[state=active]:border-primary data-[state=active]:text-fg',
        className,
      )}
      {...rest}
    />
  );
}

export function TabsContent({ className, ...rest }: ComponentPropsWithoutRef<typeof T.Content>) {
  return (
    <T.Content
      className={cn(
        'pt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        className,
      )}
      {...rest}
    />
  );
}
