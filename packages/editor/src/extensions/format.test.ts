import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { LIMITS } from '@weave/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { composerProblem, submitComposer, toDoc } from './Composer.js';
import { applyLink, normalizeLinkInput, toggleFormat, WeaveFormatKeys } from './format.js';

let editor: Editor | null = null;
const make = (content: string) => {
  editor = new Editor({
    extensions: [StarterKit.configure({ heading: false }), WeaveFormatKeys],
    content,
  });
  return editor;
};
afterEach(() => {
  editor?.destroy();
  editor = null;
});
const marksOf = (e: Editor) =>
  (e.getJSON().content?.[0]?.content?.[0]?.marks ?? []).map((m) => m.type);

describe('MSG-02 서식 단축키·툴바 명령', () => {
  it('MSG-02 Ctrl/Cmd+Shift+X는 취소선, Ctrl/Cmd+B는 굵게, Ctrl/Cmd+I는 기울임', () => {
    const e = make('<p>hello</p>');
    e.commands.selectAll();
    e.commands.keyboardShortcut('Mod-Shift-x');
    expect(marksOf(e)).toContain('strike');
    e.commands.keyboardShortcut('Mod-b');
    e.commands.keyboardShortcut('Mod-i');
    expect(marksOf(e)).toEqual(expect.arrayContaining(['bold', 'italic', 'strike']));
  });

  it('MSG-02 툴바 명령으로 코드블록·리스트를 켠다', () => {
    const e = make('<p>x</p>');
    toggleFormat(e, 'codeBlock');
    expect(e.isActive('codeBlock')).toBe(true);
    toggleFormat(e, 'codeBlock');
    toggleFormat(e, 'bulletList');
    expect(e.isActive('bulletList')).toBe(true);
  });

  it('MSG-02 링크는 http/https/mailto만. 스킴이 없으면 https://를 붙인다', () => {
    expect(normalizeLinkInput('https://sae-a.com')).toBe('https://sae-a.com');
    expect(normalizeLinkInput('sae-a.com/news')).toBe('https://sae-a.com/news');
    expect(normalizeLinkInput('a@sae-a.com')).toBe('mailto:a@sae-a.com');
    expect(normalizeLinkInput('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(normalizeLinkInput('javascript:alert(1)')).toBeNull();
    expect(normalizeLinkInput('JaVaScRiPt:alert(1)')).toBeNull();
    expect(normalizeLinkInput('data:text/html,x')).toBeNull();
    expect(normalizeLinkInput('그냥 글자')).toBeNull();
  });

  it('MSG-02 선택한 글자에 링크를 걸고, 허용하지 않는 주소는 거절한다', () => {
    const e = make('<p>세아</p>');
    e.commands.selectAll();
    expect(applyLink(e, 'javascript:alert(1)')).toBe(false);
    expect(e.isActive('link')).toBe(false);
    expect(applyLink(e, 'sae-a.com')).toBe(true);
    expect(e.getAttributes('link').href).toBe('https://sae-a.com');
    e.commands.selectAll();
    applyLink(e, '');
    expect(e.isActive('link')).toBe(false);
  });
});

describe('MSG-01 전송 처리 (Enter와 전송 버튼 공용)', () => {
  it('MSG-01 빈 입력은 보내지 않는다', () => {
    const fn = vi.fn();
    expect(submitComposer(make('<p>   </p>'), fn)).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });
  it('MSG-01 40,000자를 넘으면 보내지 않고, 이하면 보낸 뒤 입력창을 비운다', () => {
    const fn = vi.fn();
    const long = make(`<p>${'가'.repeat(LIMITS.messageMaxLength + 1)}</p>`);
    expect(submitComposer(long, fn)).toBe(false);
    long.destroy();
    const ok = make(`<p>${'가'.repeat(LIMITS.messageMaxLength)}</p>`);
    expect(submitComposer(ok, fn)).toBe(true);
    expect(fn).toHaveBeenCalledOnce();
    expect(ok.isEmpty).toBe(true);
  });
  it('onSubmit이 false를 돌려주면 입력창을 비우지 않는다 (편집 저장 등)', () => {
    const e = make('<p>hi</p>');
    submitComposer(e, () => false);
    expect(e.isEmpty).toBe(false);
  });
  it('FILE-01 첨부가 있으면 본문 없이 빈 문단 하나로 보낸다', () => {
    const fn = vi.fn();
    expect(submitComposer(make('<p></p>'), fn, true)).toBe(true);
    expect(fn).toHaveBeenCalledWith({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
});

describe('MSG-02 문서 계약 상한 (크기·깊이·노드 수)', () => {
  it('MSG-02 너무 깊게 중첩된 문서는 보내지 않고 tooComplex로 알린다', () => {
    let html = '<p>x</p>';
    for (let i = 0; i < LIMITS.messageDocMaxDepth; i++) html = `<blockquote>${html}</blockquote>`;
    const e = make(html);
    expect(composerProblem(e)).toBe('tooComplex');
    const fn = vi.fn();
    expect(submitComposer(e, fn)).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });
  it('보통 문서와 빈 문서는 문제 없음', () => {
    expect(composerProblem(make('<p>hi</p>'))).toBeUndefined();
    expect(composerProblem(make('<p></p>'))).toBeUndefined();
  });
  it('MSG-02 링크의 target·rel 같은 속성은 계약을 거치며 빠지고 href만 남는다', () => {
    const e = make('<p><a href="https://sae-a.com" target="_blank" rel="x" class="y">a</a></p>');
    const doc = toDoc(e.getJSON())!;
    const mark = (doc.content[0] as { content: { marks: { attrs: unknown }[] }[] }).content[0]!
      .marks[0]!;
    expect(mark.attrs).toEqual({ href: 'https://sae-a.com' });
  });
});
