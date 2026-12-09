import type { FileDto } from '@weave/shared';
import { Button, Dialog, FileCard, gridLayout, IconButton, ImageGrid } from '@weave/ui';
import { Pause, Play, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { useFileUrl } from '../../lib/fileUrls';
import { gridVariant, isGif, isImage, useReducedMotion } from './fileView';

// 라이트박스·PDF/동영상 뷰어는 열 때 불러온다
const ImageLightbox = lazy(() => import('./ImageLightbox'));
const FilePreview = lazy(() => import('./FilePreview'));

/** FILE-02/03 메시지 첨부: 이미지는 격자(+라이트박스), 나머지는 파일 카드. 처리 중이면 자리만 잡는다 */
export function Attachments({
  wid,
  files,
  canRemove,
  hasBody,
}: {
  wid: string;
  files: FileDto[];
  /** FILE-06 첨부만 삭제 (올린 사람·관리자) */
  canRemove: (f: FileDto) => boolean;
  /** 본문이 있는 메시지인가 (마지막 첨부는 본문이 있을 때만 지울 수 있다) */
  hasBody: boolean;
}) {
  const images = files.filter(isImage);
  const others = files.filter((f) => !isImage(f));
  const [box, setBox] = useState<number | null>(null);
  const [preview, setPreview] = useState<FileDto | null>(null);
  const [removing, setRemoving] = useState<FileDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const removable = (f: FileDto) => canRemove(f) && (hasBody || files.length > 1);

  const remove = async () => {
    const f = removing;
    if (!f) return;
    setRemoving(null);
    try {
      // 서버가 message.updated를 보낸다 → 목록은 이벤트로 바뀐다
      await api('DELETE', `/workspaces/${wid}/files/${f.id}`);
      setError(null);
      if (box !== null && images.length <= 1) setBox(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {images.length > 0 && <ImageTiles wid={wid} images={images} onOpen={setBox} />}
      {others.map((f) => (
        <AttachmentCard
          key={f.id}
          wid={wid}
          file={f}
          onPreview={() => setPreview(f)}
          {...(removable(f) ? { onRemove: () => setRemoving(f) } : {})}
        />
      ))}
      {error && (
        <p role="alert" className="text-xs text-fg-danger">
          {error}
        </p>
      )}
      {box !== null && images[box] && (
        <Suspense fallback={null}>
          <ImageLightbox
            wid={wid}
            files={images}
            index={box}
            onIndexChange={setBox}
            onClose={() => setBox(null)}
            {...(removable(images[box]) ? { onRemove: (f: FileDto) => setRemoving(f) } : {})}
          />
        </Suspense>
      )}
      {preview && (
        <Suspense fallback={null}>
          <FilePreview wid={wid} file={preview} onClose={() => setPreview(null)} />
        </Suspense>
      )}
      <Dialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('file.removeTitle')}
        description={t('file.removeBody', { name: removing?.name ?? '' })}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t('file.remove')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}

function ImageTiles({
  wid,
  images,
  onOpen,
}: {
  wid: string;
  images: FileDto[];
  onOpen: (i: number) => void;
}) {
  const layout = gridLayout(images);
  const reduced = useReducedMotion();
  // FILE-02 GIF는 기본 재생, 움직임 줄이기면 정지. 칸마다 재생/정지 버튼 (WCAG 2.2.2)
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const playing = (f: FileDto) => toggled[f.id] ?? !reduced;
  return (
    <ImageGrid
      images={images.map((f) => ({
        key: f.id,
        src: null,
        name: f.name,
        width: f.width,
        height: f.height,
      }))}
      openLabel={t('file.openImage')}
      moreLabel={(n, name) => t('file.moreImages', { count: n, name })}
      onOpen={onOpen}
      renderOverlay={(i) => {
        const f = images[i]!;
        if (
          !isGif(f) ||
          f.status !== 'ready' ||
          (layout.extra > 0 && i === layout.tiles.length - 1)
        )
          return null;
        const on = playing(f);
        return (
          <button
            type="button"
            onClick={() => setToggled((s) => ({ ...s, [f.id]: !on }))}
            aria-pressed={on}
            aria-label={t('file.gifPlay', { name: f.name })}
            title={on ? t('file.gifPause') : t('file.gifResume')}
            className="absolute bottom-1.5 left-1.5 inline-flex h-6 items-center gap-1 rounded-md bg-lightbox/80 px-1.5 text-xs font-bold text-fg-on-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {on ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
            GIF
          </button>
        );
      }}
      renderImage={(i) => {
        const tile = layout.tiles[i];
        return (
          <TileImage
            wid={wid}
            file={images[i]!}
            px={tile ? Math.max(tile.width, tile.height) : 180}
            playing={playing(images[i]!)}
            cover={layout.columns === 2}
          />
        );
      }}
    />
  );
}

function TileImage({
  wid,
  file,
  px,
  playing,
  cover,
}: {
  wid: string;
  file: FileDto;
  px: number;
  playing: boolean;
  cover: boolean;
}) {
  const ready = file.status === 'ready';
  const url = useFileUrl(wid, ready ? file.id : null, gridVariant(file, px, playing));
  if (!ready)
    return (
      <span className="flex size-full items-center justify-center text-xs text-fg-subtle">
        {file.status === 'failed' ? t('file.failed') : t('file.processing')}
      </span>
    );
  return url ? (
    <img
      src={url}
      alt=""
      draggable={false}
      className={cover ? 'size-full object-cover' : 'size-full object-contain'}
    />
  ) : null;
}

function AttachmentCard({
  wid,
  file,
  onPreview,
  onRemove,
}: {
  wid: string;
  file: FileDto;
  onPreview: () => void;
  onRemove?: () => void;
}) {
  // 원본은 처리 중에도 받을 수 있다
  const href = useFileUrl(wid, file.status === 'failed' ? null : file.id, 'original', true);
  // PDF·동영상은 내장 미리보기. 위험할 수 있는 형식(attachmentOnly)은 미리보지 않는다 (FILE-04)
  const canPreview =
    !file.attachmentOnly &&
    file.status === 'ready' &&
    (file.previewKind === 'pdf' || file.previewKind === 'video');
  return (
    <FileCard
      name={file.name}
      mime={file.mime}
      size={file.size}
      {...(file.status === 'failed'
        ? { status: t('file.failed'), error: true }
        : file.status === 'processing'
          ? { status: t('file.processing') }
          : {})}
      downloadHref={href}
      downloadLabel={t('file.download')}
      {...(canPreview ? { onOpen: onPreview, openLabel: t('file.preview') } : {})}
      {...(onRemove
        ? {
            actions: (
              <IconButton
                label={t('file.removeNamed', { name: file.name })}
                icon={<Trash2 size={15} />}
                onClick={onRemove}
              />
            ),
          }
        : {})}
    />
  );
}
