import js from '@eslint/js';
import tseslint from 'typescript-eslint';
export default [
  {
    ignores: [
      '.worktrees/**',
      'tmp/retention-db/**',
      '**/node_modules/**',
      '**/.next/**',
      '**/dist/**',
      '**/next-env.d.ts',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'contracts/out/**',
      'contracts/cache/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
];
