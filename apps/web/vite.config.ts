import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['@lookroom/studio', '@lookroom/registry'] },
});
