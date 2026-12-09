import type { FileDto } from '@weave/shared';
import { Dialog } from '@weave/ui';
import { useRef } from 'react';
import { t } from '../../i18n';
import { useFileUrl } from '../../lib/fileUrls';

/** FILE-03 PDF·동영상 내장 미리보기 (지연 로딩). 위험한 형식은 여기까지 오지 않는다(attachmentOnly) */
export default function FilePreview({
  wid,
  file,
  onClose,
}: {
  wid: string;
  file: FileDto;
  onClose: () => void;
}) {
  const url = useFileUrl(wid, file.id, 'original');
  // 연 버튼("미리보기: 파일명")으로 포커스를 돌려준다
  const opener = useRef(document.activeElement as HTMLElement | null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={file.name}
      closeLabel={t('common.close')}
      size="lg"
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (opener.current?.isConnected) opener.current.focus();
      }}
    >
      {!url ? (
        <p className="py-10 text-center text-sm text-fg-subtle">{t('common.loading')}</p>
      ) : file.previewKind === 'video' ? (
        <video src={url} controls className="max-h-[70vh] w-full rounded-lg bg-lightbox" />
      ) : (
        <iframe
          src={url}
          title={file.name}
          className="h-[70vh] w-full rounded-lg border border-line bg-canvas"
        />
      )}
    </Dialog>
  );
}
