import { Composer, type ComposerProps } from '@weave/editor';
import { renderSuggestions, useSuggestSource } from './composerFeatures';

/**
 * MSG-05 편집용 작성기. MessageRow가 편집을 시작할 때만 불러온다(Tiptap은 별도 청크).
 * 대화방·스레드 작성기와 같은 `@` `#` `:` 자동완성을 쓴다 (MSG-03, MSG-04)
 */
export default function EditComposer({
  wid,
  broadcast,
  ...props
}: Omit<ComposerProps, 'suggest' | 'renderSuggestions'> & { wid: string; broadcast: boolean }) {
  const suggest = useSuggestSource(wid, null, broadcast);
  return <Composer {...props} suggest={suggest} renderSuggestions={renderSuggestions} />;
}
