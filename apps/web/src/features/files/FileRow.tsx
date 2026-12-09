import type { FileDto } from '@weave/shared';
import { FileCard } from '@weave/ui';
import { useNavigate } from 'react-router';
import { t } from '../../i18n';
import { useFileUrl } from '../../lib/fileUrls';

/** SRCH-04 파일 결과·FILE-03 채널 "파일" 탭 공용: 카드 + 원본 메시지로 이동(?m=) + 다운로드 */
export function FileRow({
  wid,
  file,
  onNavigate,
}: {
  wid: string;
  file: FileDto;
  /** 이동하기 전에 (대화상자 닫기 등) */
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  const href = useFileUrl(wid, file.status === 'failed' ? null : file.id, 'original', true);
  const target =
    file.channelId && file.messageId ? `/w/${wid}/c/${file.channelId}?m=${file.messageId}` : null;
  return (
    <FileCard
      className="max-w-none"
      name={file.name}
      mime={file.mime}
      size={file.size}
      downloadHref={href}
      downloadLabel={t('file.download')}
      {...(target
        ? {
            onOpen: () => {
              onNavigate?.();
              void navigate(target);
            },
            openLabel: t('file.openMessage'),
          }
        : {})}
    />
  );
}
