import * as M from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface MenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  /** 값이 있으면 선택 항목(체크 표시)으로 그린다 */
  checked?: boolean;
  disabled?: boolean;
  /** 단축키 표시 (예: "Esc") */
  shortcut?: string;
}
export type MenuEntry = MenuItem | 'separator';

export interface MenuProps {
  /** 트리거로 쓸 버튼 하나 (IconButton 등). aria-haspopup/expanded는 Radix가 붙인다 */
  trigger: ReactNode;
  items: MenuEntry[];
  /** 메뉴 자체의 접근 가능한 이름 */
  label: string;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
  onOpenChange?: (open: boolean) => void;
}

const item =
  'relative flex h-8 cursor-default select-none items-center gap-2 rounded-md px-2 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted';

/** 06 §5.1 Menu: radius-lg, shadow-md, 방향키 이동·Enter 선택·Esc 닫기(Radix) */
export function Menu({
  trigger,
  items,
  label,
  align = 'end',
  side = 'bottom',
  onOpenChange,
}: MenuProps) {
  return (
    <M.Root modal={false} {...(onOpenChange ? { onOpenChange } : {})}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          aria-label={label}
          aria-labelledby={undefined}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          className="z-50 min-w-[200px] rounded-lg border border-line bg-canvas p-1 text-fg shadow-md"
        >
          {items.map((e, i) =>
            e === 'separator' ? (
              <M.Separator key={`sep-${i}`} className="my-1 h-px bg-line" />
            ) : e.checked !== undefined ? (
              <M.CheckboxItem
                key={e.key}
                checked={e.checked}
                disabled={e.disabled}
                onSelect={e.onSelect}
                className={cn(item, 'pl-8')}
              >
                <M.ItemIndicator className="absolute left-2 inline-flex">
                  <Check size={15} aria-hidden />
                </M.ItemIndicator>
                {e.label}
              </M.CheckboxItem>
            ) : (
              <M.Item
                key={e.key}
                disabled={e.disabled}
                onSelect={e.onSelect}
                className={cn(item, e.tone === 'danger' && 'text-fg-danger')}
              >
                <span className="flex-1">{e.label}</span>
                {e.shortcut && <kbd className="font-sans text-xs text-fg-subtle">{e.shortcut}</kbd>}
              </M.Item>
            ),
          )}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
