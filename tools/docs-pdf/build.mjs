// document/ 설계서(00~07)를 사람이 읽는 PDF 한 권으로 만든다 (doc-pdf 스킬).
// 사용: pnpm --filter @weave/docs-pdf build   →  document/pdf/세아위브-설계서.pdf
//
// - Markdown은 HTML을 허용하지 않고(markdown-it html:false) 렌더링한다
// - 문서마다 새 페이지, 표지·진행 현황·목차를 앞에 붙인다
// - ```mermaid 블록은 그림으로 그린다
// - 글꼴은 Pretendard(브랜드 글꼴, OFL)를 파일로 넣는다
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const docDir = join(root, 'document');
const outDir = join(docDir, 'pdf');
const outFile = join(outDir, '세아위브-설계서.pdf');
const work = join(here, '.out');
mkdirSync(outDir, { recursive: true });
mkdirSync(work, { recursive: true });

const files = readdirSync(docDir)
  .filter((f) => /^\d\d-.+\.md$/.test(f))
  .sort();
if (files.length === 0) throw new Error('document/에 NN-*.md 문서가 없습니다');

const escape = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const slug = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');

// ── 문서별 렌더링 ────────────────────────────────
const toc = [];
const chapters = [];
for (const file of files) {
  const num = file.slice(0, 2);
  const src = readFileSync(join(docDir, file), 'utf8');
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
  md.use(anchor, {
    slugify: (s) => `d${num}-${slug(s)}`,
    callback: (token, { slug: id, title }) => {
      const level = Number(token.tag.slice(1));
      if (level <= 2) toc.push({ num, level, id, title });
    },
  });
  // ```mermaid → 그림
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const t = tokens[idx];
    if (t.info.trim() === 'mermaid') return `<pre class="mermaid">${escape(t.content)}</pre>`;
    return fence(tokens, idx, opts, env, self);
  };
  // 다른 문서로 가는 링크(./04-architecture.md, 04-architecture.md#…) → PDF 안 장으로
  const linkOpen =
    md.renderer.rules.link_open ??
    ((tokens, idx, opts, env, self) => self.renderToken(tokens, idx, opts));
  md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
    const href = tokens[idx].attrGet('href') ?? '';
    const m = href.match(/^(?:\.\/)?(\d\d)-[^#]+\.md(?:#.*)?$/);
    if (m) tokens[idx].attrSet('href', `#doc-${m[1]}`);
    return linkOpen(tokens, idx, opts, env, self);
  };
  let html = md.render(src);
  // 체크박스와 보정 메모
  html = html
    .replace(/<li>\s*\[x\]\s*/gi, '<li class="task done"><span class="box">✅</span> ')
    .replace(/<li>\s*\[ \]\s*/g, '<li class="task"><span class="box">⬜</span> ')
    .replace(/<blockquote>(\s*<p>)?\s*📝/g, '<blockquote class="note">$1📝');
  const status = src.match(/상태:\s*\*\*([^*]+)\*\*/)?.[1] ?? '';
  const title = src.match(/^#\s+(.+)$/m)?.[1] ?? file;
  chapters.push({ num, file, title, status, html });
}

// ── 진행 현황: 03 요구사항 체크박스 ─────────────────
const req = readFileSync(join(docDir, '03-requirements.md'), 'utf8').split('\n');
const areas = new Map();
let cur = null;
for (const line of req) {
  const h = line.match(/^###\s+([A-Z]+)-\d+/);
  if (h) cur = h[1];
  if (!cur) continue;
  const c = line.match(/^- \[( |x)\]/i);
  if (!c) continue;
  const a = areas.get(cur) ?? { done: 0, total: 0 };
  a.total += 1;
  if (c[1].toLowerCase() === 'x') a.done += 1;
  areas.set(cur, a);
}
const sum = [...areas.values()].reduce(
  (s, a) => ({ done: s.done + a.done, total: s.total + a.total }),
  { done: 0, total: 0 },
);
const bar = (d, t) => {
  const p = t ? Math.round((d / t) * 100) : 0;
  return `<div class="bar"><span style="width:${p}%"></span></div><span class="pct">${d}/${t} (${p}%)</span>`;
};

const now = new Date();
const stamp = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  dateStyle: 'long',
  timeStyle: 'short',
}).format(now);

const cover = `
<section class="cover">
  <p class="brand">SAE-A Weave</p>
  <h1>세아위브 설계서</h1>
  <p class="sub">세아상역 사내 팀 메신저 · 설계 문서 모음</p>
  <p class="date">${escape(stamp)} 기준</p>
</section>`;

const statusPage = `
<section class="summary">
  <h1 id="summary">진행 현황</h1>
  <h2>문서 상태</h2>
  <table><thead><tr><th>문서</th><th>제목</th><th>상태</th></tr></thead><tbody>
  ${chapters.map((c) => `<tr><td>${c.num}</td><td><a href="#doc-${c.num}">${escape(c.title)}</a></td><td>${escape(c.status)}</td></tr>`).join('')}
  </tbody></table>
  <h2>요구사항 인수 조건 (03 체크박스, 테스트로 확인된 것만 체크)</h2>
  <div class="total">전체 ${bar(sum.done, sum.total)}</div>
  <table class="areas"><thead><tr><th>영역</th><th>진행</th></tr></thead><tbody>
  ${[...areas].map(([k, a]) => `<tr><td>${k}</td><td>${bar(a.done, a.total)}</td></tr>`).join('')}
  </tbody></table>
</section>`;

const tocPage = `
<section class="toc">
  <h1 id="toc">목차</h1>
  <ol>
  ${chapters
    .map(
      (c) =>
        `<li><a href="#doc-${c.num}"><b>${c.num}</b> ${escape(c.title)}</a><ul>${toc
          .filter((t) => t.num === c.num && t.level === 2)
          .map((t) => `<li><a href="#${t.id}">${escape(t.title)}</a></li>`)
          .join('')}</ul></li>`,
    )
    .join('')}
  </ol>
</section>`;

const body = chapters
  .map((c) => `<article class="chapter" id="doc-${c.num}">${c.html}</article>`)
  .join('\n');

const font = (w, f) =>
  `@font-face{font-family:'Pretendard';font-weight:${w};src:url('${pathToFileURL(join(here, 'node_modules/pretendard/dist/public/static', f)).href}') format('opentype');}`;
const css = `
${font(400, 'Pretendard-Regular.otf')}${font(600, 'Pretendard-SemiBold.otf')}${font(700, 'Pretendard-Bold.otf')}${font(900, 'Pretendard-Black.otf')}
${readFileSync(join(here, 'style.css'), 'utf8')}`;

const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>세아위브 설계서</title>
<style>${css}</style></head><body>${cover}${statusPage}${tocPage}${body}
<script src="${pathToFileURL(join(here, 'node_modules/mermaid/dist/mermaid.min.js')).href}"></script>
<script>
  window.__ready = (async () => {
    if (window.mermaid) {
      mermaid.initialize({ startOnLoad: false, theme: 'neutral', fontFamily: 'Pretendard' });
      await mermaid.run({ querySelector: 'pre.mermaid' });
    }
    await document.fonts.ready;
    return true;
  })();
</script></body></html>`;

const htmlFile = join(work, 'design.html');
writeFileSync(htmlFile, html);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
  await page.evaluate(() => window.__ready);
  await page.pdf({
    path: outFile,
    format: 'A4',
    printBackground: true,
    margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate:
      '<div style="width:100%;font-size:8px;color:#62688A;padding:0 16mm;display:flex;justify-content:space-between;font-family:sans-serif"><span>세아위브 설계서</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
  });
} finally {
  await browser.close();
}
console.log(`PDF: ${outFile}`);
console.log(`문서 ${chapters.length}개, 인수 조건 ${sum.done}/${sum.total}`);
