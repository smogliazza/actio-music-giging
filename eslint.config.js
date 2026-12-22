// SPDX-License-Identifier: Apache-2.0
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/** Domain engines stay free of React, the DOM and the network (ADR-0001). */
const pureEngines = ['music', 'notation', 'arrangement', 'timeline'].map(
  (name) => `packages/${name}-engine/src/**/*.ts`,
);

export default tseslint.config(
  { ignores: ['**/dist', '**/target', '**/node_modules', '**/generated', '**/test-results'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/test/**', '**/*.test.{ts,tsx}', '**/e2e/**'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    files: pureEngines,
    rules: {
      'no-restricted-imports': ['error', { patterns: ['react*', '@xyflow/*', 'dexie', 'zustand'] }],
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'fetch',
        'localStorage',
        'AudioContext',
      ],
    },
  },
);
