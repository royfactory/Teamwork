import type { FileDto } from '@weave/shared';
import { Lightbox, lightboxButton } from '@weave/ui';
import { Trash2 } from 'lucide-react';
import { t } from '../../i18n';
import { useFileUrl } from '../../lib/fileUrls';
import { lightboxVariant, useReducedMotion } from './fileView';

/** FILE-02 라이트박스 (지연 로딩): 큰 썸네일, 같은 메시지의 이미지 이동, 다운로드 */
export default function ImageLightbox({
  wid,
  files,
  index,
  onIndexChange,
  onClose,
  onRemove,
}: {
  wid: string;
  files: FileDto[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
  onRemove?: (f: FileDto) => void;
}) {
  const f = files[index]!;
  const reduced = useReducedMotion();
  const src = useFileUrl(wid, f.status === 'ready' ? f.id : null, lightboxVariant(f, reduced));
  const download = useFileUrl(wid, f.id, 'original', true);
  return (
    <Lightbox
      open
      onOpenChange={(o) => !o && onClose()}
      items={files.map((x, i) => ({
        key: x.id,
        name: x.name,
        src: i === index ? src : null,
        downloadHref: i === index ? download : null,
      }))}
      index={index}
      onIndexChange={onIndexChange}
      labels={{
        title: t('file.lightbox'),
        close: t('common.close'),
        prev: t('file.prevImage'),
        next: t('file.nextImage'),
        zoomIn: (p) => t('file.zoomIn', { p }),
        zoomOut: (p) => t('file.zoomOut', { p }),
        zoomed: (p) => t('file.zoomed', { p }),
        pan: t('file.pan'),
        download: t('file.download'),
        counter: (n, total) => t('file.counter', { n, total }),
        loading: t('common.loading'),
      }}
      {...(onRemove
        ? {
            actions: (
              <button
                type="button"
                className={lightboxButton}
                aria-label={t('file.removeNamed', { name: f.name })}
                title={t('file.remove')}
                onClick={() => onRemove(f)}
              >
                <Trash2 size={18} aria-hidden />
              </button>
            ),
          }
        : {})}
    />
  );
}
