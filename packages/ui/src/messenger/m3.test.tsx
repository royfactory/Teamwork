import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Avatar } from '../primitives/Avatar.js';
import { Banner } from '../primitives/Banner.js';
import { PresenceDot } from '../primitives/PresenceDot.js';
import { FileCard, fileKind, formatBytes } from './FileCard.js';
import { gridLayout, ImageGrid } from './ImageGrid.js';
import { Lightbox } from './Lightbox.js';

const labels = {
  title: '이미지 보기',
  close: '닫기',
  prev: '이전 이미지',
  next: '다음 이미지',
  zoomIn: (p: number) => `확대 (지금 ${p}%)`,
  zoomOut: (p: number) => `축소 (지금 ${p}%)`,
  zoomed: (p: number) => `${p}%`,
  pan: '확대한 이미지',
  download: '다운로드',
  counter: (n: number, t: number) => `${n} / ${t}`,
  loading: '불러오는 중',
};

describe('FILE-01·03 FileCard', () => {
  it('FILE-03 형식 아이콘·이름·크기·다운로드 링크', () => {
    render(
      <FileCard
        name="보고서.pdf"
        mime="application/pdf"
        size={1_500_000}
        downloadHref="/d"
        downloadLabel="다운로드"
      />,
    );
    expect(screen.getByText('보고서.pdf')).toBeInTheDocument();
    expect(screen.getByText('1.4 MB')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '다운로드: 보고서.pdf' })).toHaveAttribute(
      'download',
      '보고서.pdf',
    );
  });
  it('FILE-01 진행 막대와 개별 취소', () => {
    const cancel = vi.fn();
    render(
      <FileCard
        name="a.zip"
        mime="application/zip"
        size={10}
        progress={0.42}
        progressLabel="업로드"
        onCancel={cancel}
        cancelLabel="취소"
      />,
    );
    expect(screen.getByRole('progressbar', { name: '업로드: a.zip' })).toHaveAttribute(
      'aria-valuenow',
      '42',
    );
    fireEvent.click(screen.getByRole('button', { name: '취소: a.zip' }));
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('형식과 크기 표시', () => {
    expect(fileKind('application/octet-stream', 'x.xlsx')).toBe('sheet');
    expect(fileKind('image/png', 'a.png')).toBe('image');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
  });
});

describe('FILE-02 ImageGrid', () => {
  it('FILE-02 2~4장은 격자, 5장 이상은 4칸 + "+N" 버튼', () => {
    const open = vi.fn();
    const imgs = Array.from({ length: 6 }, (_, i) => ({
      key: `${i}`,
      src: null,
      name: `${i}.png`,
      width: 10,
      height: 10,
    }));
    render(
      <ImageGrid
        images={imgs}
        openLabel="이미지 열기"
        moreLabel={(n, name) => `${name} 외 이미지 ${n}장 더 보기`}
        onOpen={open}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '3.png 외 이미지 2장 더 보기' }));
    expect(open).toHaveBeenCalledWith(3);
    expect(gridLayout(imgs).extra).toBe(2);
  });
  it('FILE-02 1장은 비율로 자리를 잡는다', () => {
    render(
      <ImageGrid
        images={[{ key: 'a', src: null, name: 'a', width: 720, height: 1440 }]}
        openLabel="열기"
        moreLabel={() => ''}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '열기: a' }).parentElement).toHaveStyle({
      width: '180px',
    });
  });
});

describe('FILE-02 Lightbox', () => {
  const items = ['a', 'b', 'c'].map((k) => ({
    key: k,
    name: `${k}.png`,
    src: `/${k}`,
    downloadHref: `/d/${k}`,
  }));
  it('FILE-02 방향키로 같은 메시지의 이미지 이동, 확대·축소, 다운로드', () => {
    const onIndex = vi.fn();
    render(
      <Lightbox
        open
        onOpenChange={() => {}}
        items={items}
        index={1}
        onIndexChange={onIndex}
        labels={labels}
      />,
    );
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(onIndex).toHaveBeenLastCalledWith(2);
    fireEvent.click(screen.getByRole('button', { name: '이전 이미지' }));
    expect(onIndex).toHaveBeenLastCalledWith(0);
    expect(screen.getByRole('button', { name: '축소 (지금 100%)' })).toBeDisabled();
    // 크기를 알아야(이미지 로드) 확대할 수 있다
    const img = screen.getByRole('img', { name: 'b.png' });
    Object.defineProperty(img, 'naturalWidth', { value: 2000 });
    Object.defineProperty(img, 'naturalHeight', { value: 1000 });
    fireEvent.load(img);
    fireEvent.click(screen.getByRole('button', { name: '확대 (지금 100%)' }));
    expect(screen.getByRole('button', { name: '축소 (지금 150%)' })).toBeEnabled();
    // transform이 아니라 실제 크기가 커지고, 스크롤 영역이 포커스를 받을 수 있다
    expect(img.style.transform).toBe('');
    expect(parseFloat(img.style.width)).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: '확대한 이미지' })).toHaveAttribute('tabindex', '0');
    // 확대 중 ←/→는 스크롤에 맡기고, PageDown으로 넘긴다
    onIndex.mockClear();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(onIndex).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'PageDown' });
    expect(onIndex).toHaveBeenCalledWith(2);
    expect(screen.getByRole('link', { name: '다운로드' })).toHaveAttribute('href', '/d/b');
  });
  it('FILE-02 첫 이미지에서 이전 버튼은 aria-disabled (포커스 유지)', () => {
    const onIndex = vi.fn();
    render(
      <Lightbox
        open
        onOpenChange={() => {}}
        items={items}
        index={0}
        onIndexChange={onIndex}
        labels={labels}
      />,
    );
    const prev = screen.getByRole('button', { name: '이전 이미지' });
    expect(prev).toHaveAttribute('aria-disabled', 'true');
    expect(prev).not.toBeDisabled();
    fireEvent.click(prev);
    expect(onIndex).not.toHaveBeenCalled();
  });
  it('FILE-02 Esc로 닫는다', () => {
    const onOpen = vi.fn();
    render(
      <Lightbox
        open
        onOpenChange={onOpen}
        items={items}
        index={0}
        onIndexChange={() => {}}
        labels={labels}
      />,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpen).toHaveBeenCalledWith(false);
  });
});

describe('NOTI-04 Banner / NOTI-05 방해금지 표시', () => {
  it('NOTI-04 동작 버튼과 닫기', () => {
    const dismiss = vi.fn();
    render(
      <Banner
        actions={<button type="button">알림 켜기</button>}
        onDismiss={dismiss}
        dismissLabel="닫기"
      >
        알림을 받으려면 권한이 필요합니다
      </Banner>,
    );
    expect(screen.getByRole('button', { name: '알림 켜기' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(dismiss).toHaveBeenCalledOnce();
  });
  it('NOTI-05 방해금지는 달 모양으로 그린다', () => {
    render(<PresenceDot presence="dnd" label="방해금지 중" />);
    expect(screen.getByRole('img', { name: '방해금지 중' })).toHaveAttribute(
      'data-presence',
      'dnd',
    );
  });
  it('AUTH-06 아바타 이미지가 깨지면 이니셜로 대신한다', () => {
    const { container } = render(<Avatar userId="u" name="김지은" src="/x.png" />);
    fireEvent.error(container.querySelector('img')!);
    // 이니셜은 ::before(data-initials)로 그린다: 장식이라 글자 노드·접근성 이름에 섞이지 않는다 (UX-06)
    expect(container.querySelector('[data-initials="지은"]')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('지은');
  });
});

describe('SRCH-01 SearchResultCard', () => {
  it('SRCH-01 원문 링크: 일반 클릭은 앱 안 이동, 수정 키는 브라우저에 맡긴다', async () => {
    const { SearchResultCard } = await import('./SearchResultCard.js');
    const nav = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <SearchResultCard
        channel="#배포"
        author="김지은"
        time="오후 3:20"
        dateTime="2026-12-08T06:20:00Z"
        body={<mark>배포</mark>}
        threadLabel="스레드 답글"
        href="/w/1/c/2?m=3"
        onNavigate={nav}
      />,
    );
    // UX-06 보이는 본문도 이름에 들어간다 (Label in Name)
    const link = screen.getByRole('link', { name: '#배포 스레드 답글 김지은 오후 3:20 배포' });
    expect(link).toHaveAttribute('href', '/w/1/c/2?m=3');
    expect(screen.getByText('스레드 답글')).toBeInTheDocument();
    fireEvent.click(link, { ctrlKey: true });
    expect(nav).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(nav).toHaveBeenCalledOnce();
  });
});
