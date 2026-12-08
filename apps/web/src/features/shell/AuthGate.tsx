import { Spinner } from '@weave/ui';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { refreshSession } from '../../api/client';
import { t } from '../../i18n';
import { useSession } from '../../stores/session';

const LoginPage = lazy(() => import('../auth/LoginPage').then((m) => ({ default: m.LoginPage })));

/** 시작할 때 Refresh 쿠키로 세션을 복구한다. 없으면 로그인 화면 */
export function AuthGate({ children }: { children: ReactNode }) {
  const status = useSession((s) => s.status);
  useEffect(() => {
    if (status === 'unknown') void refreshSession();
  }, [status]);
  const spinner = (
    <div className="flex h-full items-center justify-center text-fg-muted">
      <Spinner size={24} label={t('common.loading')} />
    </div>
  );
  if (status === 'unknown') return spinner;
  if (status === 'anon')
    return (
      <Suspense fallback={spinner}>
        <LoginPage />
      </Suspense>
    );
  return <>{children}</>;
}
