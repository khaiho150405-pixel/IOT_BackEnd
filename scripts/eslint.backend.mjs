// ESLint for backend code written for the web app (docs/web/PLAN.md 3.5): src/web/**, new tests
// and scripts. Code that predates the web app is listed in LEGACY and not linted.
import tseslint from '../backend/node_modules/typescript-eslint/dist/index.js';

const LEGACY = [
  'src/aiot/**', 'src/auth/**', 'src/network/**', 'src/main.ts',
  'test/audio.test.ts', 'test/auth.test.ts', 'test/gateway.test.ts', 'test/gemini.test.ts', 'test/mqtt.test.ts',
  'test/network.test.ts', 'test/sensor.test.ts', 'test/skills.test.ts', 'test/world.test.ts',
  'scripts/*.cjs', 'scripts/*.js', 'scripts/*.ts', 'scripts/*.py',
];

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', '.e2e/**', 'public/**', 'music/**', ...LEGACY] },
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.mjs'],
    extends: [tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { console: 'readonly', process: 'readonly' } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-console': 'off',
      eqeqeq: ['error', 'smart'],
    },
  },
);
