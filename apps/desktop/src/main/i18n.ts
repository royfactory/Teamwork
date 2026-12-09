import type { DesktopLanguage } from '@weave/shared';

// 셸이 직접 그리는 문자열(메뉴, 트레이, 뱃지 설명, 대화상자). 웹 UI 문자열은 apps/web i18n에 있다 (UX-07).
// 알림 제목·본문은 웹이 자기 언어로 만들어 넘긴다

const ko = {
  'app.name': '세아위브',
  'menu.app.about': '세아위브 정보',
  'menu.app.preferences': '설정…',
  'menu.app.hide': '세아위브 가리기',
  'menu.app.hideOthers': '기타 가리기',
  'menu.app.unhide': '모두 보기',
  'menu.app.quit': '세아위브 종료',
  'menu.file': '파일',
  'menu.edit': '편집',
  'menu.edit.undo': '실행 취소',
  'menu.edit.redo': '다시 실행',
  'menu.edit.cut': '잘라내기',
  'menu.edit.copy': '복사',
  'menu.edit.paste': '붙여넣기',
  'menu.edit.pasteAndMatchStyle': '서식 없이 붙여넣기',
  'menu.edit.selectAll': '모두 선택',
  'menu.edit.find': '검색',
  'menu.view': '보기',
  'menu.view.back': '뒤로',
  'menu.view.forward': '앞으로',
  'menu.view.reload': '새로 고침',
  'menu.view.devTools': '개발자 도구',
  'menu.view.resetZoom': '실제 크기',
  'menu.view.zoomIn': '확대',
  'menu.view.zoomOut': '축소',
  'menu.view.fullscreen': '전체 화면',
  'menu.window': '창',
  'menu.window.minimize': '최소화',
  'menu.window.zoom': '확대/축소',
  'menu.window.close': '창 닫기',
  'menu.window.front': '모두 앞으로 가져오기',
  'menu.help': '도움말',
  'menu.help.openWeb': '웹 브라우저에서 열기',
  'menu.help.version': '버전 {version}',
  'tray.open': '세아위브 열기',
  'tray.dnd': '방해금지',
  'tray.dndOneHour': '방해금지 (1시간)',
  'tray.quit': '종료',
  'tray.tooltip': '세아위브',
  'tray.tooltipMentions': '세아위브 · 멘션 {count}개',
  'dialog.configError': '앱 설정이 잘못되어 시작할 수 없습니다.',
} as const;

export type MessageKey = keyof typeof ko;

const en: Record<MessageKey, string> = {
  'app.name': 'Sae-A Weave',
  'menu.app.about': 'About Sae-A Weave',
  'menu.app.preferences': 'Settings…',
  'menu.app.hide': 'Hide Sae-A Weave',
  'menu.app.hideOthers': 'Hide Others',
  'menu.app.unhide': 'Show All',
  'menu.app.quit': 'Quit Sae-A Weave',
  'menu.file': 'File',
  'menu.edit': 'Edit',
  'menu.edit.undo': 'Undo',
  'menu.edit.redo': 'Redo',
  'menu.edit.cut': 'Cut',
  'menu.edit.copy': 'Copy',
  'menu.edit.paste': 'Paste',
  'menu.edit.pasteAndMatchStyle': 'Paste and Match Style',
  'menu.edit.selectAll': 'Select All',
  'menu.edit.find': 'Search',
  'menu.view': 'View',
  'menu.view.back': 'Back',
  'menu.view.forward': 'Forward',
  'menu.view.reload': 'Reload',
  'menu.view.devTools': 'Developer Tools',
  'menu.view.resetZoom': 'Actual Size',
  'menu.view.zoomIn': 'Zoom In',
  'menu.view.zoomOut': 'Zoom Out',
  'menu.view.fullscreen': 'Full Screen',
  'menu.window': 'Window',
  'menu.window.minimize': 'Minimize',
  'menu.window.zoom': 'Zoom',
  'menu.window.close': 'Close Window',
  'menu.window.front': 'Bring All to Front',
  'menu.help': 'Help',
  'menu.help.openWeb': 'Open in Web Browser',
  'menu.help.version': 'Version {version}',
  'tray.open': 'Open Sae-A Weave',
  'tray.dnd': 'Do Not Disturb',
  'tray.dndOneHour': 'Do Not Disturb (1 hour)',
  'tray.quit': 'Quit',
  'tray.tooltip': 'Sae-A Weave',
  'tray.tooltipMentions': 'Sae-A Weave · Mentions: {count}',
  'dialog.configError': "The app isn't set up correctly and can't start.",
};

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * UX-07 셸 언어: 웹이 setLanguage로 알려 준 마지막 값(settings.json에 저장)이 있으면 그것,
 * 없으면 OS 언어(영어면 영어, 나머지는 한국어)
 */
export function resolveShellLanguage(
  stored: DesktopLanguage | null,
  osLocale: string,
): DesktopLanguage {
  return stored ?? (osLocale.toLowerCase().startsWith('en') ? 'en' : 'ko');
}

/** 'ko'·'en' 또는 OS 언어 문자열. 영어면 영어, 나머지는 기본 한국어 */
export function createTranslator(locale: string): Translate {
  const dict: Record<MessageKey, string> = locale.toLowerCase().startsWith('en') ? en : ko;
  return (key, vars) =>
    dict[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));
}
