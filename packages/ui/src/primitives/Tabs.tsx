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
      className={cn('flex gap-1 border-b border-line', className)}
      {...rest}
    />
  );
}

export function TabsTrigger({ className, ...rest }: ComponentPropsWithoutRef<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        '-mb-px border-b-2 border-transparent px-3 py-2 text-sm font-semibold text-fg-muted transition-colors duration-[120ms] hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus data-[state=active]:border-primary data-[state=active]:text-fg',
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
