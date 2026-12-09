import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AuthGate } from '../features/shell/AuthGate';
import { WorkspaceIndex, WorkspaceLayout } from '../features/shell/WorkspaceLayout';
import { SlugRedirect } from '../features/shell/SlugRedirect';
import { appPath, BASE_PATH } from '../lib/basePath';

// 메시지 화면(작성기 Tiptap 포함)은 따로 불러온다. 레일·사이드바가 먼저 그려진다
const ChannelView = lazy(() =>
  import('../features/channel/ChannelView').then((m) => ({ default: m.ChannelView })),
);

const ThreadsView = lazy(() =>
  import('../features/thread/ThreadsView').then((m) => ({ default: m.ThreadsView })),
);
const ActivityView = lazy(() =>
  import('../features/activity/ActivityView').then((m) => ({ default: m.ActivityView })),
);
const InviteAcceptPage = lazy(() =>
  import('../features/invites/InviteAcceptPage').then((m) => ({ default: m.InviteAcceptPage })),
);

// ADM-01·02, WS-05 관리 화면 (관리자·소유자)
const AdminPage = lazy(() => import('../features/admin/AdminPage'));
const SearchPage = lazy(() => import('../features/search/SearchPage'));
// NOTI-06 수신 거부는 로그인 없이 연다 (AuthGate 밖)
const UnsubscribePage = lazy(() => import('../features/unsubscribe/UnsubscribePage'));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const router = createBrowserRouter(
  [
    { path: '/', element: <WorkspaceLayout /> },
    {
      path: '/w/:wid',
      element: <WorkspaceLayout />,
      children: [
        { index: true, element: <WorkspaceIndex /> },
        { path: 'c/:cid', element: <ChannelView /> },
        { path: 'threads', element: <ThreadsView /> },
        { path: 'activity', element: <ActivityView /> },
        { path: 'search', element: <SearchPage /> },
        { path: 'admin', element: <AdminPage /> },
      ],
    },
    // WS-05 slug 주소 (이전 slug는 30일 동안 새 워크스페이스로 보낸다)
    { path: '/s/:slug/*', element: <SlugRedirect /> },
    // WS-03 초대 수락 (로그인 후 미리보기·수락)
    {
      path: '/invite/:token',
      element: (
        <Suspense fallback={null}>
          <InviteAcceptPage />
        </Suspense>
      ),
    },
    { path: '*', element: <Navigate to="/" replace /> },
  ],
  { basename: BASE_PATH || undefined },
);

/** `/unsubscribe/{token}` (메일 링크) → 토큰. 아니면 null */
export function unsubscribeToken(pathname: string): string | null {
  const prefix = appPath('/unsubscribe/');
  if (!pathname.startsWith(prefix)) return null;
  return decodeURIComponent(pathname.slice(prefix.length).split('/')[0] ?? '');
}

export function App() {
  const unsub = unsubscribeToken(location.pathname);
  if (unsub !== null)
    return (
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={null}>
          <UnsubscribePage token={unsub} />
        </Suspense>
      </QueryClientProvider>
    );
  return (
    <QueryClientProvider client={queryClient}>
      <AuthGate>
        <RouterProvider router={router} />
      </AuthGate>
    </QueryClientProvider>
  );
}
