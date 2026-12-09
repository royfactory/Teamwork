import { Banner, Button } from '@weave/ui';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
import { isDesktop, useDesktopPermission } from '../../platform/desktopBridge';
import { realtime } from '../../realtime/socket';
import {
  bannerDismissed,
  dismissBanner,
  notificationsSupported,
  requestNotifyPermission,
  useNotifyPermission,
} from './notifier';

/**
 * NOTI-04 브라우저 알림 권한은 첫 진입에 묻지 않는다. 사이드바 배너의 [알림 켜기]를 눌렀을 때만 묻는다.
 * 거부했으면 브라우저 설정에서 바꾸는 방법을 안내한다
 */
export function NotifyBanner() {
  const permission = useNotifyPermission((s) => s.permission);
  const desktop = useDesktopPermission();
  const [hidden, setHidden] = useState(bannerDismissed);
  const close = () => {
    dismissBanner();
    setHidden(true);
  };
  // DESK-02 데스크톱 앱: OS가 알림을 거부했을 때만 시스템 설정 안내 (권한을 받기 전에는 띄우지 않는다)
  if (isDesktop()) {
    if (hidden || !desktop.known || desktop.permission === 'granted') return null;
    return (
      <Banner
        surface="sidebar"
        className="mb-3"
        icon={<Bell size={14} />}
        onDismiss={close}
        dismissLabel={t('notify.bannerDismiss')}
      >
        {t('desktop.osPermissionDenied')}
      </Banner>
    );
  }
  if (!notificationsSupported() || permission === 'granted' || hidden) return null;
  return (
    <Banner
      surface="sidebar"
      className="mb-3"
      icon={<Bell size={14} />}
      onDismiss={close}
      dismissLabel={t('notify.bannerDismiss')}
      actions={
        permission === 'default' ? (
          <Button
            size="sm"
            onClick={() =>
              void requestNotifyPermission().then((p) => {
                realtime.resendFocus();
                if (p === 'granted') void import('./push').then((m) => m.enablePush());
              })
            }
          >
            {t('notify.enable')}
          </Button>
        ) : undefined
      }
    >
      {permission === 'denied' ? t('notify.bannerDenied') : t('notify.bannerBody')}
    </Banner>
  );
}
