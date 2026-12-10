import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js', 'tests/component/**/*.test.js'],
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'https://altay.test' } },
  },
});
