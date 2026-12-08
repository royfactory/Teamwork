import weave from '@weave/config/eslint';

export default [
  ...weave,
  {
    // NestJS DI는 데코레이터 메타데이터가 필요하다. consistent-type-imports가 주입 대상 import를 type으로 바꾸지 않게 한다.
    files: ['apps/server/**/*.ts'],
    languageOptions: {
      parserOptions: { emitDecoratorMetadata: true, experimentalDecorators: true },
    },
  },
];
