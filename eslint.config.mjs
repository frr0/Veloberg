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
  },
  // Baseline: violations that existed when ESLint was added, switched off per file.
  // Remove a file from here once it is fixed (#276); never add one.
  {
    files: [
      'src/components/DataSourcesCard.tsx',
      'src/components/RecordsPanel.tsx',
      'src/components/SessionSummaryModal.tsx',
      'src/components/views/ActivityDetailView.tsx',
      'src/components/views/RideStudioView.tsx',
      'src/context/AppContext.tsx',
      'src/hooks/useActivityHistory.ts',
      'src/services/workout/workoutEngine.ts',
    ],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
  {
    files: [
      'src/components/NumberInput.tsx',
      'src/components/RecordsPanel.tsx',
      'src/components/SessionSummaryModal.tsx',
      'src/components/views/RideStudioView.tsx',
      'src/context/AppContext.tsx',
    ],
    rules: { 'react-hooks/exhaustive-deps': 'off' },
  },
  // A real bug: a hook after an early return (#275).
  {
    files: ['src/components/DataSourcesCard.tsx'],
    rules: { 'react-hooks/rules-of-hooks': 'off' },
  }
);
