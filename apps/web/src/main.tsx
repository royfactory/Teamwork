// 가장 먼저: zod 전역 설정(CSP eval 시험 끄기)
import './lib/zodCsp';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { startLanguageSync } from './lib/languageSync';
import './styles.css';

// UX-05 라이트/다크: OS 설정을 따른다
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () =>
  document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light');
applyTheme();
dark.addEventListener('change', applyTheme);

// UX-04 모바일 키보드: 보이는 영역 높이를 --app-height로 (iOS Safari는 키보드가 dvh를 줄이지 않는다)
const vv = window.visualViewport;
if (vv) {
  const applyHeight = () => {
    // 핀치 확대 중에는 보이는 영역이 작아져도 앱 높이를 바꾸지 않는다
    if (Math.abs(vv.scale - 1) > 0.01) return;
    document.documentElement.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
  };
  applyHeight();
  vv.addEventListener('resize', applyHeight);
}

// UX-07 서버에 저장된 화면 언어를 따른다 (로그인·refresh·me.updated). 데스크톱 셸 메뉴 언어도 맞춘다
startLanguageSync();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
