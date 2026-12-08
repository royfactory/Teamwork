declare module 'virtual:emoji-chars' {
  /** 단축 이름(GitHub) → 이모지 글자. 빌드할 때 만든다 (emoji-map.plugin.ts) */
  const chars: Record<string, string>;
  export default chars;
}
