import { desktopDeepLinkUrl } from '@weave/shared';
import { Banner, Button } from '@weave/ui';
import { Monitor } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
import {
  desktopOfferDismissed,
  dismissDesktopOffer,
  initialMessageLink,
  isDesktop,
  type MessageLinkEntry,
} from '../../platform/desktopBridge';

/**
 * DESK-05 웹에서 메시지 링크로 들어오면 "데스크톱 앱에서 열기"를 제안한다.
 * 페이지를 처음 연 주소가 메시지 링크일 때만 보인다. 닫으면 이 기기에서 다시 보이지 않는다
 */
export function DesktopLinkOffer({
  wid,
  workspaceSlug,
  entry = initialMessageLink(),
}: {
  wid: string;
  workspaceSlug: string;
  entry?: MessageLinkEntry | null;
}) {
  const [hidden, setHidden] = useState(desktopOfferDismissed);
  if (isDesktop() || hidden || !entry || entry.wid !== wid) return null;
  const close = () => {
    dismissDesktopOffer();
    setHidden(true);
  };
  const open = () => {
    // 브라우저가 OS에 넘긴다. 앱이 없으면 아무 일도 없거나 브라우저가 안내한다
    window.location.href = desktopDeepLinkUrl({
      workspaceSlug,
      channelId: entry.channelId,
      messageId: entry.messageId,
    });
  };
  return (
    <Banner
      icon={<Monitor size={14} />}
      className="rounded-none px-4 py-1 text-xs"
      onDismiss={close}
      dismissLabel={t('desktop.offerDismiss')}
      actions={
        <Button size="sm" variant="secondary" onClick={open}>
          {t('desktop.openInApp')}
        </Button>
      }
    >
      {t('desktop.offerBody')}
    </Banner>
  );
}
