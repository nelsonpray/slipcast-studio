import { defineConfig } from 'vitest/config';

const includeReal = process.env.RUN_REAL_MODEL_TESTS === '1';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: includeReal ? 120000 : 30000,
    exclude: includeReal
      ? ['node_modules/**', 'dist/**']
      : ['node_modules/**', 'dist/**', 'src/geometry/__tests__/realModel.test.ts'],
  },
});
