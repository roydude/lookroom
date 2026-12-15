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

it.skipIf(!chrome)(
  'runs commands, retries from the previous state and waits for explicit export',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-commands-'));
    try {
      await copyFile(
        new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url),
        join(cwd, 'sample.jpg'),
      );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(6000);
          const errors: Error[] = [];
          const requests: string[] = [];
          page.on('pageerror', (e) => errors.push(e));
          page.on('request', (req) => {
            if (req.method() === 'POST') requests.push(new URL(req.url()).pathname);
          });
          await page.goto(server.url);
          const dialog = page.getByRole('dialog', { name: '명령' });
          const input = dialog.getByRole('textbox', { name: '명령', exact: true });
          const toast = page.locator('.lr-command-toast');
          const open = async () => {
            await page.keyboard.press('Control+k');
            await input.waitFor();
          };
          const run = async (prompt: string, local = true) => {
            await open();
            await input.fill(prompt);
            await dialog.getByText(local ? '즉시 실행' : 'AI 에이전트', { exact: true }).waitFor();
            await input.press('Enter');
            await dialog.waitFor({ state: 'hidden' });
            await toast.waitFor();
          };
          await page.locator('.lr-frame').waitFor();
          await open();
          await input.fill('노란기는 빼지 말고 접시만 밝게');
          await dialog.getByText('AI 에이전트', { exact: true }).waitFor();
          await dialog.getByText('Local Smart').waitFor();
          await page.keyboard.press('Meta+k');
          await dialog.waitFor({ state: 'hidden' });
          await run('그리드');
          await page.locator('.lr-grid').waitFor();
          await toast.getByText('되돌리기').click();
          await page.locator('.lr-frame').waitFor();

          await run('노란기 -20');
          expect((await adapter.loadState()).variants[0].recipe.hsl.yellow.s).toBe(-20);
          const retry = page.waitForRequest(
            (req) => req.url().endsWith('/api/agent/command') && req.postDataJSON().forceAi,
          );
          await toast.getByText('AI 재분석').click();
          expect((await retry).postDataJSON()).toMatchObject({
            prompt: '노란기 -20',
            forceAi: true,
            activeVariantId: null,
          });
          await toast.getByText('되돌리기').waitFor();
          expect(await toast.getByText('AI 재분석').count()).toBe(0);
          expect(await toast.textContent()).toContain('Local Smart');
          expect((await adapter.loadState()).variants).toHaveLength(1);
          await toast.getByText('되돌리기').click();
          await expect.poll(async () => (await adapter.loadState()).variants).toHaveLength(0);

          await run('네이버 블로그 966 내보내기');
          const modal = page.getByRole('dialog', { name: '내보내기' });
          expect(await modal.getByLabel('게시 위치').inputValue()).toBe('naver-blog');
          expect(await modal.getByLabel('가로 폭').inputValue()).toBe('966');
          expect(await modal.getByLabel('대표 썸네일').inputValue()).toBe('1:1');
          await page.keyboard.press('Escape');
          await modal.waitFor({ state: 'hidden' });
          expect(requests).not.toContain('/api/export');

          await run('노란기 -20');
          await open();
          await dialog.locator('summary').click();
          await dialog.getByText('현재 보정을 단축 명령으로 저장').click();
          await dialog.getByLabel('단축 명령', { exact: true }).fill('내 아침');
          await dialog.getByRole('button', { name: '저장', exact: true }).click();
          await dialog.locator('.lr-shortcut').waitFor();
          await page.keyboard.press('Escape');
          await run('노란기 -10');
          await open();
          await dialog.locator('summary').click();
          await dialog.locator('.lr-shortcut').click();
          await toast.getByText('AI 재분석').waitFor();
          expect((await adapter.loadState()).variants[0].recipe.hsl.yellow.s).toBe(-20);
          await open();
          await dialog.locator('summary').click();
          await dialog.getByText('1회 사용').waitFor();
          await dialog.getByRole('button', { name: '삭제 내 아침' }).click();
          await dialog.locator('.lr-shortcut').waitFor({ state: 'hidden' });
          await page.keyboard.press('Escape');

          await run('성수동 브런치 4종', false);
          await run('성수동 브런치 4종', false);
          const cards = page.locator('.lr-grid button');
          expect(await cards.count()).toBe(4);
          expect(await cards.first().getAttribute('aria-pressed')).toBe('true');
          expect(
            await page
              .locator('.lr-grid')
              .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
          ).toBe(2);
          await open();
          await dialog.getByRole('button', { name: '등록' }).click();
          await dialog.locator('.lr-promotion').waitFor({ state: 'hidden' });
          await input.fill('성수동 브런치 4종');
          await dialog.getByText('즉시 실행').waitFor();
          await page.keyboard.press('Escape');
          await run('1:1');
          await page.locator('.lr-safe').waitFor();
          await toast.getByText('되돌리기').click();
          await page.locator('.lr-grid').waitFor();
          await run('다크');
          await page.locator('.lr-dark').waitFor();
          await page.keyboard.press('Control+z');
          await page.locator('.lr-dark').waitFor({ state: 'hidden' });
          await run('영문');
          await toast.getByText('Re-run with AI').waitFor();
          await page.getByRole('button', { name: 'Command', exact: true }).click();
          await page.getByPlaceholder('What should we adjust?', { exact: false }).fill('Grid view');
          await page.getByText('Instant', { exact: true }).waitFor();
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
  },
  30000,
);

it.skipIf(!chrome)(
  'keeps the command dock undimmed, reports progress and refreshes history on undo',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-history-'));
    try {
      await copyFile(
        new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url),
        join(cwd, 'sample.jpg'),
      );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
          page.setDefaultTimeout(6000);
          const errors: Error[] = [];
          page.on('pageerror', (e) => errors.push(e));
          await page.goto(server.url);
          const frame = page.locator('.lr-frame');
          const dock = page.locator('main .lr-command');
          const input = dock.getByRole('textbox', { name: '명령', exact: true });
          const history = page.getByRole('dialog', { name: '적용된 기록' });
          const trigger = page.locator('.lr-history-trigger');
          const toast = page.locator('.lr-command-toast');
          await frame.waitFor();
          await trigger.click();
          await history.getByText('아직 적용한 기록이 없어요.', { exact: false }).waitFor();
          await page.keyboard.press('Escape');
          await history.waitFor({ state: 'hidden' });
          const photo = await frame.boundingBox();
          const clip = {
            x: Math.round(photo!.x + photo!.width * 0.25),
            y: Math.round(photo!.y + photo!.height * 0.25),
            width: 60,
            height: 40,
          };
          const pixels = await page.screenshot({ clip });
          await page.keyboard.press('Meta+k');
          await input.waitFor();
          expect(await dock.evaluate((el) => getComputedStyle(el).animationName)).toBe('lr-cmd-enter');
          await dock.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}));
          expect(await page.locator(':modal').count()).toBe(0);
          expect((await page.screenshot({ clip })).equals(pixels)).toBe(true);
          const main = await page.locator('main').boundingBox();
          const strip = await page.locator('.lr-strip').boundingBox();
          const rect = await dock.boundingBox();
          expect(rect!.width).toBe(600);
          expect(Math.abs(rect!.x + rect!.width / 2 - main!.x - main!.width / 2)).toBeLessThan(1);
          expect(strip!.y - rect!.y - rect!.height).toBeCloseTo(10, 0);
          expect(rect!.y).toBeGreaterThan(main!.y + main!.height / 2);
          const circle = async () => {
            const button = dock.locator('.lr-prompt button');
            const check = async () => {
              const size = await button.boundingBox();
              expect(size?.width).toBe(34);
              expect(Math.abs(size!.width - size!.height)).toBeLessThanOrEqual(1);
              expect(await button.evaluate((el) => getComputedStyle(el).padding)).toBe('0px');
              expect(await button.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('50%');
            };
            await check();
            await button.hover();
            await check();
            await page.mouse.move(0, 0);
            await button.focus();
            await check();
          };
          await circle();
          await input.fill('노란기 -20');
          await circle();
          await dock.locator('.lr-prompt button.lr-primary').click();
          await toast.getByText('즉시 적용: 노란기 -20').waitFor();
          await toast.locator('svg.lucide-check').waitFor();
          expect(await toast.evaluate((el) => getComputedStyle(el).animationName)).toBe('lr-toast-enter');
          await page.locator('.lr-applied .lr-frame').waitFor();
          expect(await frame.evaluate((el) => getComputedStyle(el).animationName)).toBe('lr-applied-pulse');
          expect(await trigger.innerText()).toBe('1');
          await trigger.click();
          const latest = history.locator('li').first();
          await latest.getByText('즉시', { exact: true }).waitFor();
          expect(await latest.locator('time').innerText()).toMatch(/^\d\d:\d\d:\d\d$/);
          expect(await latest.locator('.lr-history-label').innerText()).toContain('노란기 -20');
          await history.getByRole('button', { name: '실행 취소' }).click();
          await history.locator('li[data-undone=true]').getByText('취소됨').waitFor();
          expect(await latest.innerText()).toContain('실행 취소');
          await history.getByRole('button', { name: '다시 실행' }).click();
          await latest.getByText('다시 실행').waitFor();
          expect(await history.locator('li[data-undone=true]').count()).toBe(0);
          await page.keyboard.press('Control+k');
          await history.waitFor({ state: 'hidden' });
          await input.fill('성수동 브런치 4종');
          let release!: () => void;
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          await page.route(
            '**/api/agent/command',
            async (route) => {
              await gate;
              await route.continue();
            },
            { times: 1 },
          );
          await input.press('Enter');
          try {
            await dock.getByText('입력됨').waitFor();
            await dock.getByText('AI 분석 중').waitFor();
            expect(await input.isDisabled()).toBe(true);
            expect(await input.inputValue()).toBe('성수동 브런치 4종');
            expect(
              await dock.locator('.lr-spinner').evaluate((el) => getComputedStyle(el).animationName),
            ).toBe('lr-cmd-spin');
            expect(
              await dock.locator('.lr-prompt').evaluate((el) => getComputedStyle(el).animationName),
            ).toBe('lr-cmd-processing');
          } finally {
            release();
          }
          await dock.waitFor({ state: 'hidden' });
          await toast.getByText('적용됨:', { exact: false }).waitFor();
          await page.locator('.lr-applied .lr-survey').waitFor();
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.keyboard.press('Control+k');
          await input.waitFor();
          expect(await dock.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
          expect((await dock.boundingBox())?.width).toBe(362);
          expect(
            await input.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return document.elementFromPoint(r.left + 3, r.top + r.height / 2) === el;
            }),
          ).toBe(true);
          expect(await page.locator('header').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
          await page.mouse.click(12, 110);
          await dock.waitFor({ state: 'hidden' });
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
  },
  30000,
);
