import { defineConfig } from 'vitest/config';
import { existsSync } from 'node:fs';

if (existsSync('../.env')) process.loadEnvFile('../.env');

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    setupFiles: ['./test/offline-weather.ts'],
  },
});
