import { Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from '@weave/ui';
import { useParams, useSearchParams } from 'react-router';
import { t } from '../../i18n';
import { canManageWorkspace } from '../../lib/workspacePermissions';
import { useWorkspaces } from '../../stores/workspace';
import { MembersPanel } from './MembersPanel';
import { WorkspaceSettingsPanel } from './WorkspaceSettingsPanel';

export type AdminTab = 'members' | 'settings';

/**
 * ADM-01·02 멤버 관리, WS-05 워크스페이스 설정 (`/w/:wid/admin?tab=members|settings`).
 * 관리자·소유자만. 역할이 바뀌면(member.role_changed) 바로 다시 판단한다 — 서버도 403으로 막는다
 */
export default function AdminPage() {
  const { wid } = useParams();
  const ws = useWorkspaces((s) => (wid ? s.byWs[wid] : undefined));
  const [params, setParams] = useSearchParams();
  const tab: AdminTab = params.get('tab') === 'settings' ? 'settings' : 'members';
  if (!ws)
    return (
      <div className="flex h-full items-center justify-center text-fg-muted">
        <Spinner size={24} label={t('common.loading')} />
      </div>
    );
  if (!canManageWorkspace(ws.me.role))
    return (
      <div role="alert" className="p-8 text-sm text-fg-muted">
        {t('admin.forbidden')}
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <header className="flex h-14 shrink-0 items-center border-b border-line px-6 max-md:px-3">
        <h2 className="text-lg font-bold text-fg">
          {t('admin.title', { name: ws.workspace.name })}
        </h2>
      </header>
      <div className="w-full max-w-5xl px-6 py-4 max-md:px-3">
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
          <TabsList label={t('admin.tabs')}>
            <TabsTrigger value="members">{t('admin.members')}</TabsTrigger>
            <TabsTrigger value="settings">{t('admin.settings')}</TabsTrigger>
          </TabsList>
          <TabsContent value="members">
            <MembersPanel ws={ws} />
          </TabsContent>
          <TabsContent value="settings">
            {/* 다른 워크스페이스로 옮기면 양식을 새로 채운다 */}
            <WorkspaceSettingsPanel key={ws.wid} ws={ws} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
