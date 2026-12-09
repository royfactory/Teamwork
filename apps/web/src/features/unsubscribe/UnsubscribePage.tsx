import type { EmailUnsubscribeResponse } from '@weave/shared';
import { Button } from '@weave/ui';
import { MailX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { appPath } from '../../lib/basePath';

/**
 * NOTI-06 이메일 수신 거부 (로그인 불필요). 메일 링크를 여는 것만으로는 끄지 않는다 — 메일 보안 검사기가
 * 링크를 미리 열어도 꺼지지 않도록 [이메일 알림 끄기]를 눌러야 POST한다
 */
export default function UnsubscribePage({ token }: { token: string }) {
  const [state, setState] = useState<
    { s: 'idle' } | { s: 'busy' } | { s: 'done'; ws: string } | { s: 'error'; msg: string }
  >({ s: 'idle' });
  useEffect(() => {
    // 토큰이 들어 있는 주소를 다른 사이트에 보내지 않는다
    const meta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    const prev = meta?.content;
    if (meta) meta.content = 'no-referrer';
    return () => {
      if (meta && prev) meta.content = prev;
    };
  }, []);
  const valid = /^[A-Za-z0-9_.-]{20,512}$/.test(token);
  const submit = async () => {
    setState({ s: 'busy' });
    try {
      const r = await api<EmailUnsubscribeResponse>('POST', '/email/unsubscribe', { token });
      setState({ s: 'done', ws: r.workspace.name });
    } catch (e) {
      // 위조·만료·형식이 틀린 토큰(400·404·410)은 전용 문구. 네트워크·서버 오류는 일반 문구
      const status = (e as { status?: number }).status;
      setState({
        s: 'error',
        msg:
          status === 400 || status === 404 || status === 410
            ? t('unsubscribe.invalid')
            : errorText(e),
      });
    }
  };
  return (
    <main className="flex h-full items-center justify-center bg-subtle p-6">
      <section
        aria-labelledby="unsub-title"
        className="w-full max-w-[440px] rounded-xl border border-line bg-canvas p-6 text-fg shadow-md"
      >
        <MailX size={28} aria-hidden className="text-fg-muted" />
        <h1 id="unsub-title" className="mt-3 text-2xl font-bold">
          {t('unsubscribe.title')}
        </h1>
        {state.s === 'done' ? (
          <p role="status" className="mt-2 text-sm text-fg">
            {t('unsubscribe.done', { workspace: state.ws })}
          </p>
        ) : !valid ? (
          <p role="alert" className="mt-2 text-sm text-fg-danger">
            {t('unsubscribe.invalid')}
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-fg-muted">{t('unsubscribe.body')}</p>
            {state.s === 'error' && (
              <p role="alert" className="mt-2 text-sm text-fg-danger">
                {state.msg}
              </p>
            )}
            <Button className="mt-4" loading={state.s === 'busy'} onClick={() => void submit()}>
              {t('unsubscribe.confirm')}
            </Button>
          </>
        )}
        <p className="mt-4 text-xs text-fg-subtle">
          {t('unsubscribe.settingsHint')}{' '}
          <a href={appPath('/')} className="text-fg-link underline">
            {t('unsubscribe.openApp')}
          </a>
        </p>
      </section>
    </main>
  );
}
