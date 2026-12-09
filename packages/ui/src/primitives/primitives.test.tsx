import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge.js';
import { IconButton } from './IconButton.js';
import { Menu } from './Menu.js';
import { Select } from './Select.js';
import { Switch } from './Switch.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs.js';
import { Toolbar } from './Toolbar.js';
import { Tooltip } from './Tooltip.js';

describe('Badge', () => {
  it('NOTI-01 99를 넘으면 99+로 표시하고 0이면 그리지 않는다', () => {
    const { rerender, container } = render(<Badge count={150} label="멘션 150개" />);
    expect(screen.getByText('99+')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('멘션 150개')).toHaveClass('sr-only'); // 앞 공백은 이름 사이 구분 // 숫자 대신 이 문구가 읽힌다
    rerender(<Badge count={99} label="멘션 99개" />);
    expect(screen.getByText('99')).toBeInTheDocument();
    rerender(<Badge count={0} label="없음" />);
    expect(container).toBeEmptyDOMElement();
  });
  it('label이 없으면 뱃지 전체를 읽지 않고, dot은 개수 없이 점만 그린다', () => {
    const { container, rerender } = render(<Badge count={3} />);
    expect(container.textContent).toBe('3');
    expect(container.querySelector('[aria-hidden="true"]')).toHaveTextContent('3');
    rerender(<Badge variant="dot" label="안 읽음" />);
    expect(container.textContent?.trim()).toBe('안 읽음');
  });
});

describe('Toolbar', () => {
  it('Tab 정지점은 하나이고 ←/→/Home/End로 버튼 사이를 옮긴다', () => {
    render(
      <Toolbar label="서식">
        <IconButton label="굵게" icon="B" />
        <IconButton label="기울임" icon="I" pressed />
        <IconButton label="코드" icon="C" />
      </Toolbar>,
    );
    const bar = screen.getByRole('toolbar', { name: '서식' });
    const [b, i, c] = ['굵게', '기울임', '코드'].map((n) =>
      screen.getByRole('button', { name: n }),
    );
    expect(b).toHaveAttribute('tabindex', '0');
    expect(i).toHaveAttribute('tabindex', '-1');
    expect(i).toHaveAttribute('aria-pressed', 'true');
    b!.focus();
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(i).toHaveFocus();
    expect(i).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(bar, { key: 'End' });
    expect(c).toHaveFocus();
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(b).toHaveFocus();
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    expect(c).toHaveFocus();
  });
});

describe('Switch', () => {
  it('role=switch와 aria-checked로 상태를 알리고 누르면 바뀐다', () => {
    function Host() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onCheckedChange={setOn} label="음소거" description="알림 끔" />;
    }
    render(<Host />);
    const sw = screen.getByRole('switch', { name: '음소거' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('알림 끔');
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });
  it('비활성 상태에서는 바뀌지 않는다', () => {
    const fn = vi.fn();
    render(<Switch checked={false} onCheckedChange={fn} label="x" disabled />);
    fireEvent.click(screen.getByRole('switch'));
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('Select', () => {
  it('라벨로 찾을 수 있고 값을 바꾼다', () => {
    const fn = vi.fn();
    render(
      <Select
        label="정렬"
        value="name"
        onChange={(e) => fn(e.target.value)}
        options={[
          { value: 'name', label: '이름순' },
          { value: 'members', label: '멤버 수순' },
        ]}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: '정렬' }), {
      target: { value: 'members' },
    });
    expect(fn).toHaveBeenCalledWith('members');
  });
});

describe('Tabs', () => {
  it('탭 목록과 패널을 역할로 찾고, 방향키로 탭을 바꾼다', async () => {
    render(
      <Tabs defaultValue="a">
        <TabsList label="설정">
          <TabsTrigger value="a">프로필</TabsTrigger>
          <TabsTrigger value="b">보안</TabsTrigger>
        </TabsList>
        <TabsContent value="a">A 내용</TabsContent>
        <TabsContent value="b">B 내용</TabsContent>
      </Tabs>,
    );
    expect(screen.getByRole('tablist', { name: '설정' })).toBeInTheDocument();
    const a = screen.getByRole('tab', { name: '프로필' });
    expect(a).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('A 내용');
    act(() => a.focus());
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getByRole('tab', { name: '보안' })).toHaveFocus());
  });
});

describe('Menu', () => {
  it('키보드로 열고 항목을 고르면 onSelect가 불린다', async () => {
    const fn = vi.fn();
    render(
      <Menu
        label="메시지 메뉴"
        trigger={<IconButton label="더보기" icon="…" />}
        items={[
          { key: 'a', label: '안 읽음으로 표시', onSelect: fn },
          'separator',
          { key: 'b', label: '알파벳순', checked: true, onSelect: () => {} },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: '더보기' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(await screen.findByRole('menu', { name: '메시지 메뉴' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox', { name: '알파벳순' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: '안 읽음으로 표시' }));
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('Tooltip', () => {
  it('포커스를 받으면 내용을 보여준다 (키보드 사용자)', async () => {
    render(
      <Tooltip content="12월 8일 오후 3:20 편집" delayMs={0}>
        <span tabIndex={0}>(편집됨)</span>
      </Tooltip>,
    );
    act(() => screen.getByText('(편집됨)').focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('12월 8일 오후 3:20 편집');
  });
  it('내용이 없으면 감싸지 않는다', () => {
    render(
      <Tooltip content="">
        <span>x</span>
      </Tooltip>,
    );
    expect(screen.getByText('x')).not.toHaveAttribute('data-state');
  });
});

describe('Button / TextField (ADM 디자인 검토 H1·M3)', () => {
  it('UX-06 loading이면 disabled 대신 aria-disabled: 포커스가 남고 클릭·제출은 막는다', async () => {
    const { Button } = await import('./Button.js');
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    render(
      <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
        <Button type="submit" loading onClick={onClick}>
          저장
        </Button>
      </form>,
    );
    const btn = screen.getByRole('button', { name: '저장' });
    btn.focus();
    expect(btn).not.toHaveAttribute('disabled');
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(btn);
  });

  it('UX-06 오류가 있어도 도움말과 오류를 둘 다 aria-describedby로 읽는다', async () => {
    const { TextField } = await import('./TextField.js');
    render(<TextField label="크기" hint="1~1024" error="범위를 벗어났습니다" />);
    const input = screen.getByLabelText('크기');
    expect(input).toHaveAccessibleDescription('범위를 벗어났습니다 1~1024');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});
