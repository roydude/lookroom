import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
const entry = (name: string) => fileURLToPath(new URL('./packages/' + name + '.ts', import.meta.url));
export default defineConfig({
  resolve: {
    alias: {
      '@lookroom/engine/browser': entry('engine/src/browser'),
      '@lookroom/engine': entry('engine/src/index'),
      '@lookroom/core': entry('core/src/index'),
      '@lookroom/registry/luts': fileURLToPath(new URL('./packages/registry/luts', import.meta.url)),
      '@lookroom/registry': entry('registry/src/index'),
    },
  },
  test: { include: ['packages/*/test/*.test.ts', 'apps/web/test/*.test.ts'] },
});
