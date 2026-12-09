import { Banner, Button } from '@weave/ui';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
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
  const [hidden, setHidden] = useState(bannerDismissed);
  if (!notificationsSupported() || permission === 'granted' || hidden) return null;
  const close = () => {
    dismissBanner();
    setHidden(true);
  };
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
