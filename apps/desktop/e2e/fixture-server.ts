import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// 가짜 웹 앱: 브리지가 있으면 이벤트를 window.__events에 쌓고, 알림 클릭·딥링크를 받으면 그 주소로 이동한다
// (실제 웹 연동은 apps/web/src/platform이 한다 — 여기서는 셸이 올바른 값을 넘기는지만 본다)
const PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>fixture</title></head>
<body><a id="ext" href="https://example.com/out" target="_blank">ext</a>
<script>
  window.__events = [];
  const d = window.weaveDesktop;
  if (d) {
    d.onNotificationClick((t) => {
      window.__events.push({ type: 'notification-click', t });
      history.pushState(null, '', '/w/' + t.wid + '/c/' + t.channelId + '?m=' + t.messageId);
    });
    d.onDeepLink((l) => {
      window.__events.push({ type: 'deep-link', l });
      history.pushState(null, '', '/deeplink/' + l.workspaceSlug + '/' + l.channelId + (l.messageId ? '?m=' + l.messageId : ''));
    });
    d.onCommand((c) => window.__events.push({ type: 'command', c }));
  }
</script></body></html>`;

/** 한 쪽짜리 빈 PDF (PDF 미리보기 iframe 확인용) */
const PDF = (() => {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offs) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
})();

export async function startFixture(): Promise<{ origin: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.url === '/a.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end(PDF);
      return;
    }
    if (req.url === '/pdf') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<iframe id="p" src="/a.pdf" width="400" height="400"></iframe><iframe id="x" src="https://example.com/"></iframe>',
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
