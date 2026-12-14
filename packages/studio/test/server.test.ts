import { it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { createStudioServer, runCli } from '@lookroom/cli';
import { decodeImageFile, renderRgba8 } from '@lookroom/engine';
import { createLocalStudioAdapter } from '../src/adapter.js';
const chrome =
  process.env.CHROME_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((p) => existsSync(p));
it('serves the Vite SPA and renders the same proxy pixels in the worker', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'lookroom-studio-'));
  try {
    const input = join(cwd, 'sample.jpg');
    await copyFile(new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url), input);
    expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
    const server = await createStudioServer({ cwd, port: 0 });
    try {
      expect(server.studioAvailable).toBe(true);
      expect(await (await fetch(server.url)).text()).toContain('type="module"');
      const adapter = createLocalStudioAdapter(server.url);
      const preset = (await adapter.loadCatalog()).find((p) => p.kind === 'preset')!;
      const state = await adapter.addVariant({ recipe: preset.recipe });
      if (!chrome) return;
      const browser = await chromium.launch({ executablePath: chrome });
      try {
        const page = await browser.newPage();
        const errors: Error[] = [];
        page.on('pageerror', (e) => errors.push(e));
        page.setDefaultTimeout(10000);
        await page.goto(server.url);
        const raw = await decodeImageFile(input);
        const expected = renderRgba8(raw.data, raw.width, raw.height, preset.recipe);
        await page.waitForFunction(
          (w) =>
            document.querySelector<HTMLCanvasElement>('.lr-frame canvas')?.width === w &&
            document.querySelector<HTMLCanvasElement>('.lr-strip button:nth-child(2) canvas')?.width === w,
          expected.width,
        );
        const hash = await page
          .locator('.lr-frame canvas')
          .first()
          .evaluate(async (canvas: HTMLCanvasElement) => {
            const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
            return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
          });
        expect(hash).toBe(createHash('sha256').update(expected.data).digest('hex'));
        await page.locator('.lr-language').click();
        const amount = page.getByLabel('Amount', { exact: true });
        await amount.fill('88');
        await amount.fill('74');
        await expect.poll(async () => (await adapter.loadState()).variants[0].recipe.amount).toBe(0.74);
        expect((await adapter.loadState()).historyCount).toBe(state.historyCount + 1);
        await adapter.addVariant({ duplicateOf: state.activeVariantId! });
        await page.getByText('Agent added a new variant').waitFor();
        await page.locator('.lr-handle').focus();
        await page.keyboard.press('Shift+ArrowRight');
        expect(await page.locator('.lr-handle').getAttribute('aria-valuenow')).toBe('40');
        await page.keyboard.down('Space');
        await page.locator('.lr-hold').waitFor();
        await page.keyboard.up('Space');
        await page.keyboard.press('g');
        const card = page.locator('.lr-grid button').nth(1);
        await card.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Delete' }).click();
        await page.getByText('Look deleted').waitFor();
        expect((await adapter.loadState()).variants.map((v) => v.id)).not.toContain(state.activeVariantId);
        await page.keyboard.press('Control+z');
        await page.locator('.lr-grid button').nth(2).waitFor();
        await card.click();
        await page.locator('.lr-handle').waitFor();
        const tile = page.locator('.lr-strip .lr-tile').nth(1);
        await tile.click({ button: 'right' });
        await page.keyboard.press('Escape');
        await page.getByRole('menu').waitFor({ state: 'hidden' });
        await tile.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Duplicate' }).click();
        await page.locator('.lr-strip .lr-tile').nth(3).waitFor();
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);
