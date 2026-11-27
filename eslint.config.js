import testingConfig from '@agentpulselabs/eslint-config/testing';

export default [
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      '.coverage/**',
      'client/**',
      'mockup/**',
      '.agents/**',
      '.platform/**',
    ],
  },
  ...testingConfig,
  // Existing test-loader bootstrap files legitimately invoke node:module register() before tests run:
  {
    files: ['test/**/register*.mjs', 'test/**/register*.js'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
];
