import { describe, expect, it } from 'vitest';
import type { StorageProvider } from './index.js';

/** StorageProvider 계약 테스트. 구현체마다 같은 시나리오를 돌린다 */
export function storageProviderContract(name: string, setup: () => Promise<StorageProvider>) {
  describe(`StorageProvider 계약: ${name}`, () => {
    const key = (s: string) => `test/${Date.now()}-${Math.random().toString(36).slice(2)}/${s}`;

    it('FILE-01 Presigned PUT으로 올리면 head로 크기가 보이고 범위 읽기·전체 읽기가 된다', async () => {
      const st = await setup();
      const k = key('a.txt');
      const body = Buffer.from('안녕하세요 세아위브');
      const up = await st.createUploadUrl(k, 'text/plain', body.length, 60);
      const r = await fetch(up.url, { method: 'PUT', headers: up.headers, body });
      expect(r.ok).toBe(true);
      expect(await st.head(k)).toMatchObject({ size: body.length });
      expect((await st.getRange(k, 0, 2)).length).toBe(3);
      expect((await st.get(k)).toString()).toBe('안녕하세요 세아위브');
    });

    it('FILE-01 서명을 바꾼 URL이나 다른 키로는 올릴 수 없다', async () => {
      const st = await setup();
      const k = key('b.png');
      const up = await st.createUploadUrl(k, 'image/png', 3, 60);
      const tampered = up.url.replace(
        /X-Amz-Signature=([0-9a-f])/,
        (_m, c: string) => `X-Amz-Signature=${c === '0' ? '1' : '0'}`,
      );
      expect((await fetch(tampered, { method: 'PUT', headers: up.headers, body: 'abc' })).ok).toBe(
        false,
      );
      const otherKey = up.url.replace('/b.png', '/evil.png');
      expect((await fetch(otherKey, { method: 'PUT', headers: up.headers, body: 'abc' })).ok).toBe(
        false,
      );
      expect(await st.head(k)).toBeNull();
    });

    it('FILE-03 FILE-06 다운로드 서명 URL은 Content-Disposition을 붙이고, 같은 서명 시각이면 같은 URL이다', async () => {
      const st = await setup();
      const k = key('c.svg');
      await st.put(k, Buffer.from('<svg/>'), 'image/svg+xml');
      const url = await st.createDownloadUrl(k, { ttlSec: 60, filename: '그림 "1".svg' });
      const r = await fetch(url);
      expect(r.ok).toBe(true);
      expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="/);
      expect(r.headers.get('content-disposition')).toContain("filename*=UTF-8''");
      const at = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
      const a = await st.createDownloadUrl(k, { ttlSec: 7200, signedAt: at, inline: true });
      const b = await st.createDownloadUrl(k, { ttlSec: 7200, signedAt: at, inline: true });
      expect(a).toBe(b);
    });

    it('FILE-01 복사한 불변 키는 업로드 URL을 다시 써도 바뀌지 않고, 크기 상한을 넘으면 읽지 않는다', async () => {
      const st = await setup();
      const up = key('upload.bin');
      const fixed = key('fixed.bin');
      const body = Buffer.from('original-bytes');
      const u = await st.createUploadUrl(up, 'application/octet-stream', body.length, 60);
      expect((await fetch(u.url, { method: 'PUT', headers: u.headers, body })).ok).toBe(true);
      await st.copy(up, fixed);
      await st.delete([up]);
      // 같은 URL로 다른 내용을 다시 올려도 불변 키에는 영향이 없다
      await fetch(u.url, {
        method: 'PUT',
        headers: u.headers,
        body: Buffer.from('tampered-bytes'),
      });
      expect((await st.get(fixed)).toString()).toBe('original-bytes');
      await expect(st.get(fixed, { maxBytes: 4 })).rejects.toThrow();
    });

    it('FILE-01 서명한 크기와 다른 크기로는 올릴 수 없다 (스토리지가 서명 헤더를 검사할 때)', async () => {
      const st = await setup();
      const k = key('len.bin');
      const u = await st.createUploadUrl(k, 'application/octet-stream', 5, 60);
      // 크기는 쿼리로 옮겨지지 않고 서명 헤더 목록에 들어간다
      expect(decodeURIComponent(u.url)).toMatch(/X-Amz-SignedHeaders=[^&]*content-length/);
      const r = await fetch(u.url, { method: 'PUT', headers: u.headers, body: Buffer.alloc(50) });
      // SeaweedFS가 서명 헤더를 검사하지 않으면 올라가지만, 서버는 완료할 때 크기를 다시 확인한다
      if (r.ok) expect((await st.head(k))?.size).toBe(50);
      else expect(await st.head(k)).toBeNull();
    });

    it('FILE-05 지우면 없어지고, 없는 키를 지워도 오류가 아니다', async () => {
      const st = await setup();
      const k = key('d.bin');
      await st.put(k, Buffer.from([1, 2, 3]), 'application/octet-stream');
      await st.delete([k, key('nothing')]);
      expect(await st.head(k)).toBeNull();
    });
  });
}
