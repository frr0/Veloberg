// @ts-check
// Only rules that catch bugs: hook dependencies and unhandled promises.
// No style rules. See issue #226.
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: ['dist/**', 'android/**', 'ios/**', 'docs/**', 'e2e/**', '**/__tests__/**', 'node_modules/**'],
  },
  {
    files: ['src/**/*.{ts,tsx}', 'worker/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@typescript-eslint': tseslint.plugin, 'react-hooks': reactHooks },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
    },
  }
);
