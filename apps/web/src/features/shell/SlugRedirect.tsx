import { useQuery } from '@tanstack/react-query';
import type { ResolveSlugResponse } from '@weave/shared';
import { Button, Spinner } from '@weave/ui';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';

/** `/s/{slug}/나머지` → `/w/{id}/나머지` (쿼리·해시 유지). 경로를 바꿀 뿐 권한은 서버가 본다 */
export function slugTarget(
  r: Pick<ResolveSlugResponse, 'workspaceId'>,
  rest: string,
  search = '',
  hash = '',
): string {
  const tail = rest.replace(/^\/+/, '');
  return `/w/${r.workspaceId}${tail ? `/${tail}` : ''}${search}${hash}`;
}

/** slug로 워크스페이스를 찾는다. 이전 slug(30일)면 서버가 redirected=true와 지금 slug를 준다 (WS-05) */
export const resolveSlug = (slug: string) =>
  api<ResolveSlugResponse>('GET', `/workspaces/by-slug/${encodeURIComponent(slug)}`);

/**
 * WS-05 slug 주소. 바꾼 뒤 30일 동안 이전 slug로 들어와도 새 주소로 보낸다.
 * 앱 안 주소는 ID 기준(`/w/:wid`)이므로 slug가 바뀌어도 그 뒤 링크는 깨지지 않는다
 */
export function SlugRedirect() {
  const { slug = '', '*': rest = '' } = useParams();
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['by-slug', slug],
    queryFn: () => resolveSlug(slug),
    retry: false,
    staleTime: 60_000,
  });
  if (q.data) return <Navigate to={slugTarget(q.data, rest, search, hash)} replace />;
  if (q.isError)
    return (
      <div role="alert" className="p-8 text-fg-muted">
        <p>
          {(q.error as { status?: number }).status === 404
            ? t('slug.notFound')
            : errorText(q.error)}
        </p>
        <Button
          className="mt-3"
          size="sm"
          variant="secondary"
          onClick={() => navigate('/', { replace: true })}
        >
          {t('slug.home')}
        </Button>
      </div>
    );
  return (
    <div className="flex h-full items-center justify-center text-fg-muted">
      <Spinner size={24} label={t('common.loading')} />
    </div>
  );
}
