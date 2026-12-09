import { SessionResponse, type LoginBody } from '@weave/shared';
import { Button, TextField } from '@weave/ui';
import { useState, type FormEvent } from 'react';
import { api, setSession } from '../../api/client';
import { errorText, t } from '../../i18n';
import { browserTimeZone } from '../../lib/format';
import { isDesktop } from '../../platform/desktopBridge';

const DEV_ACCOUNTS = ['alice', 'bob', 'carol', 'dan'] as const;
const DEV_PASSWORD = 'weave-dev-1234';

/**
 * AUTH-02 더미 계정 로그인 (Microsoft Entra ID 연결 전 임시).
 * 로그인하면 AuthGate가 지금 주소를 그대로 그린다: `/`면 마지막으로 보던 워크스페이스·대화방으로 간다(WorkspaceLayout)
 */
export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const s = SessionResponse.parse(
        await api('POST', '/auth/login', {
          email,
          password,
          clientType: isDesktop() ? 'desktop' : 'web',
          // AUTH-06 시간대 기본값은 브라우저 시간대. 사용자가 직접 바꾼 적이 없으면 서버가 이 값으로 맞춘다
          ...(browserTimeZone() ? { timezone: browserTimeZone() } : {}),
        } satisfies LoginBody),
      );
      setSession(s);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center bg-subtle p-6">
      <div className="w-full max-w-[400px] rounded-xl bg-canvas p-8 shadow-md">
        <p className="text-base font-bold text-fg-brand">{t('app.name')}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-[-0.2px] text-fg">{t('login.title')}</h1>
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4" noValidate>
          <TextField
            label={t('login.email')}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <TextField
            label={t('login.password')}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            error={error}
          />
          <Button type="submit" size="lg" loading={busy} disabled={!email || !password}>
            {t('login.submit')}
          </Button>
        </form>
        {import.meta.env.DEV && (
          <section
            className="mt-6 rounded-lg border border-line bg-subtle p-3"
            aria-label={t('login.devAccounts')}
          >
            <p className="text-xs text-fg-muted">{t('login.devNotice')}</p>
            <p className="mt-2 text-xs font-semibold text-fg">{t('login.devAccounts')}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {DEV_ACCOUNTS.map((h) => (
                <Button
                  key={h}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setEmail(`${h}@sae-a.test`);
                    setPassword(DEV_PASSWORD);
                  }}
                >
                  {h}
                </Button>
              ))}
            </div>
            <p className="mt-1 text-xs text-fg-subtle">
              {t('login.passwordIs', { password: DEV_PASSWORD })}
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
