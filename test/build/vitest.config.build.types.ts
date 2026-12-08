import { defineConfig } from 'vite';
export default defineConfig({
  test: {
    name: 'types',
    environment: 'node',
    include: ['types.test.build.ts']
  }
});
