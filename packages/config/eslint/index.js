// 세아위브 공용 ESLint 설정 (flat config)
// - 07 §2 의존성 방향을 no-restricted-imports로 강제한다
// - UI 코드에서 hex 색, primitive 색 클래스, dangerouslySetInnerHTML을 금지한다 (06 §7, MSG-02)
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const APPS = ['@weave/server', '@weave/web', '@weave/desktop'];
const restrict = (packages, extraPatterns = []) => ({
  'no-restricted-imports': [
    'error',
    {
      paths: packages.map((name) => ({
        name,
        message: '07-folder-structure §2 의존성 방향 위반입니다.',
      })),
      patterns: [
        { group: APPS, message: '앱(apps/*)은 다른 앱을 import하지 않습니다 (07 §2).' },
        ...extraPatterns,
      ],
    },
  ],
});

const PRIMITIVE_COLOR =
  '\\b(bg|text|border|ring|outline|fill|stroke|from|to|via)-(blue|ink|sand|pine|red|green|amber)-\\d{2,3}\\b';
const HEX = '#[0-9A-Fa-f]{3}([0-9A-Fa-f]{3})?([0-9A-Fa-f]{2})?\\b';
const uiRules = {
  'no-restricted-syntax': [
    'error',
    { selector: `Literal[value=/${HEX}/]`, message: 'hex 색 대신 시맨틱 토큰을 쓰세요 (06 §7).' },
    {
      selector: `TemplateElement[value.raw=/${HEX}/]`,
      message: 'hex 색 대신 시맨틱 토큰을 쓰세요 (06 §7).',
    },
    {
      selector: `Literal[value=/${PRIMITIVE_COLOR}/]`,
      message: 'primitive 색 클래스 대신 시맨틱 토큰 클래스를 쓰세요 (06 §7).',
    },
    {
      selector: `TemplateElement[value.raw=/${PRIMITIVE_COLOR}/]`,
      message: 'primitive 색 클래스 대신 시맨틱 토큰 클래스를 쓰세요 (06 §7).',
    },
    {
      selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
      message: '메시지는 @weave/editor 렌더러로만 그립니다 (MSG-02).',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-proxied/**',
      'tools/docs-pdf/.out/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/node_modules/**',
      'document/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node }, ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['apps/web/**', 'packages/ui/**', 'packages/editor/**'],
    languageOptions: { globals: { ...globals.browser } },
  },

  // 도구 스크립트: Playwright page.evaluate 안에서 브라우저 전역을 쓴다
  { files: ['tools/**'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },

  // ── 의존성 방향 (07 §2) ─────────────────────────────
  {
    files: ['packages/shared/**'],
    rules: restrict(
      [],
      [{ group: ['@weave/*'], message: 'packages/shared는 다른 내부 패키지에 의존하지 않습니다.' }],
    ),
  },
  {
    files: ['packages/db/**'],
    rules: restrict(['@weave/ui', '@weave/editor', '@weave/providers']),
  },
  {
    files: ['packages/providers/**'],
    rules: restrict(['@weave/db', '@weave/ui', '@weave/editor']),
  },
  {
    files: ['packages/editor/**'],
    rules: restrict(['@weave/db', '@weave/providers', '@weave/ui']),
  },
  {
    files: ['packages/ui/**'],
    rules: restrict(['@weave/db', '@weave/providers', '@weave/editor']),
  },
  { files: ['apps/web/**'], rules: restrict(['@weave/db', '@weave/providers']) },
  {
    files: ['apps/desktop/**'],
    rules: restrict(['@weave/db', '@weave/providers', '@weave/ui', '@weave/editor']),
  },
  {
    files: ['apps/server/**'],
    rules: restrict(
      ['@weave/ui'],
      [
        {
          group: ['@weave/providers/*/*'],
          message: 'Provider 구현체를 직접 import하지 말고 인터페이스와 팩토리만 쓰세요 (02 §5).',
        },
      ],
    ),
  },

  // 테스트에서는 응답 JSON을 다루기 위해 any를 허용한다
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/test/**/*.ts', 'tests/e2e/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },

  // ── UI 규칙 (06 §7, MSG-02) ─────────────────────────
  {
    files: ['apps/web/src/**', 'packages/ui/src/**', 'packages/editor/src/**'],
    ignores: ['**/*.test.*'],
    rules: uiRules,
  },
);
