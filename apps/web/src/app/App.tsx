import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { AuthGate } from '../features/shell/AuthGate';
import { WorkspaceIndex, WorkspaceLayout } from '../features/shell/WorkspaceLayout';
import { BASE_PATH } from '../lib/basePath';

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
      ],
    },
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

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthGate>
        <RouterProvider router={router} />
      </AuthGate>
    </QueryClientProvider>
  );
}
