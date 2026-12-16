import { it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { chromium, type Page } from 'playwright-core';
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
function previewHash(page: Page) {
  return page
    .locator('.lr-frame canvas')
    .first()
    .evaluate(async (canvas: HTMLCanvasElement) => {
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    });
}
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
        const hash = await previewHash(page);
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
  'removes filmstrip photos by hover and context menu, undoes from empty, and insets select chevrons',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-film-'));
    try {
      const sample = new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url);
      for (const name of ['a.jpg', 'b.jpg']) await copyFile(sample, join(cwd, name));
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0 });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        await adapter.addVariant({ name: '긴 보정안 이름 '.repeat(8) });
        await adapter.addVariant({ name: 'Very long variant name '.repeat(3) });
        const before = await adapter.loadState();
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          const errors: Error[] = [];
          page.on('pageerror', (e) => errors.push(e));
          page.setDefaultTimeout(7000);
          await page.goto(server.url);
          const tiles = page.locator('.lr-film .lr-tile');
          const remove = page.getByRole('button', { name: '목록에서 제외 (원본 파일 유지)' }).first();
          await tiles.nth(1).waitFor();
          expect(await remove.getAttribute('data-tooltip')).toBe('목록에서 제외 (원본 파일 유지)');
          const opacity = () => remove.evaluate((el) => getComputedStyle(el).opacity);
          expect(await opacity()).toBe('0');
          await tiles.first().hover();
          await expect.poll(opacity).toBe('1');
          await remove.click();
          const toast = page.getByText('목록에서 제외했어요. 원본 파일은 그대로 남아 있어요.');
          await toast.waitFor();
          expect(await tiles.allTextContents()).toEqual(['b.jpg']);
          await page.keyboard.press('Meta+z');
          await tiles.nth(1).waitFor();
          expect((await adapter.loadState()).variants).toEqual(before.variants);
          await tiles.nth(1).click({ button: 'right' });
          expect(await page.getByRole('menuitem').allTextContents()).toEqual(['목록에서 제외']);
          await page.getByRole('menuitem', { name: '목록에서 제외' }).click();
          await tiles.nth(1).waitFor({ state: 'detached' });
          expect(await tiles.allTextContents()).toEqual(['a.jpg']);
          await tiles.first().focus();
          await expect.poll(opacity).toBe('1');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Enter');
          await page.getByText('표시할 사진이 없어요. 되돌리거나 사진 폴더를 다시 불러와 보세요.').waitFor();
          expect(await page.getByRole('button', { name: '실행 취소', exact: true }).isEnabled()).toBe(true);
          await page.keyboard.press('Meta+z');
          await tiles.first().waitFor();
          expect(await tiles.allTextContents()).toEqual(['a.jpg']);
          await page.keyboard.press('Meta+z');
          await tiles.nth(1).waitFor();
          expect((await adapter.loadState()).photos).toEqual(before.photos);

          for (const [width, stroke] of [
            [1280, '57606a'],
            [320, 'a1a7b5'],
          ] as const) {
            await page.setViewportSize({ width, height: 800 });
            if (width === 320) await page.getByRole('button', { name: '다크 모드' }).click();
            await page.locator('header .lr-primary').click();
            await page.locator('dialog select').first().waitFor();
            const styles = await page
              .locator('footer select, .lr-utils select, dialog select')
              .evaluateAll((nodes) =>
                nodes.map((node) => {
                  const css = getComputedStyle(node);
                  const rect = node.getBoundingClientRect();
                  return {
                    appearance: css.appearance,
                    padding: parseFloat(css.paddingRight),
                    background: css.backgroundImage,
                    size: css.backgroundSize,
                    ellipsis: css.textOverflow,
                    textWidth: rect.width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
                    visible: rect.left >= 0 && rect.right <= innerWidth,
                  };
                }),
              );
            expect(styles.length).toBeGreaterThanOrEqual(5);
            for (const style of styles) {
              expect(style).toMatchObject({
                appearance: 'none',
                size: '12px 12px',
                ellipsis: 'ellipsis',
                visible: true,
              });
              expect(style.background).toContain(stroke);
              expect(style.padding).toBeGreaterThanOrEqual(24);
              expect(style.textWidth).toBeGreaterThanOrEqual(24);
            }
            await page.keyboard.press('Escape');
          }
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
          expect(await toast.textContent()).toContain('AI 응답을 받지 못해 기본 방식으로 적용했어요.');
          expect((await adapter.loadState()).variants).toHaveLength(1);
          await toast.getByText('되돌리기').click();
          await expect.poll(async () => (await adapter.loadState()).variants).toHaveLength(0);

          await run('성수동 브런치 느낌으로 보정해줘', false);
          const single = await adapter.loadState();
          expect(single.variants).toHaveLength(1);
          await run('가운데 피사체(여자친구)에 포커스되도록 해줘.', false);
          const focused = await adapter.loadState();
          expect(focused.variants).toHaveLength(1);
          expect(focused.activeVariantId).toBe(single.activeVariantId);
          expect(focused.variants[0].recipe.effects.focus).toMatchObject({
            mode: 'subject',
            center: [0.5, 0.5],
          });
          await toast.getByText('되돌리기').click();
          await expect
            .poll(async () => (await adapter.loadState()).variants[0].recipe.effects.focus.mode)
            .toBe('off');
          await page.keyboard.press('Control+z');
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
          await page.getByRole('button', { name: 'Chat with AI', exact: true }).click();
          await page.getByPlaceholder('Try “Focus on the person in the middle”').fill('Grid view');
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
  'opens AI priority and saves reordered, disabled and reset providers via the local adapter',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-priority-'));
    try {
      await copyFile(
        new URL('../../../apps/web/public/samples/food.jpg', import.meta.url),
        join(cwd, 'a.jpg'),
      );
      await writeFile(join(cwd, process.platform === 'win32' ? 'agy.exe' : 'agy'), '', { mode: 0o700 });
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: cwd });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(6000);
          await page.goto(server.url);
          await page.locator('.lr-frame').waitFor();
          await page.keyboard.press('Meta+k');
          const dock = page.locator('.lr-command');
          const toggle = dock.getByRole('button', { name: 'AI 연결 순서' });
          const panel = dock.getByRole('region', { name: 'AI 연결 순서' });
          await toggle.waitFor();
          expect(await panel.count()).toBe(0);
          await toggle.click();
          await panel.getByText('위 순서대로 AI를 연결해요. 실패하면 다음 AI로 자동 전환돼요.').waitFor();
          expect(await panel.getByText('설치됨', { exact: true }).count()).toBe(1);
          expect(await panel.getByText('미설치', { exact: true }).count()).toBe(2);
          const names = () => panel.locator('.lr-provider-row > span:nth-child(2)').allTextContents();
          expect(await names()).toEqual(['Codex', 'Antigravity', 'Claude']);
          expect(await panel.getByRole('button', { name: 'Codex 위로 올리기' }).isDisabled()).toBe(true);
          expect(await panel.getByRole('button', { name: 'Claude 아래로 내리기' }).isDisabled()).toBe(true);
          const save = async (name: string, role: 'button' | 'switch' = 'button') => {
            const response = page.waitForResponse(
              (r) => r.url().endsWith('/api/agent/settings') && r.request().method() === 'PUT',
            );
            await panel.getByRole(role, { name }).click();
            const saved = await response;
            expect(saved.ok()).toBe(true);
            return saved.request().postDataJSON();
          };
          const order = ['antigravity', 'codex', 'claude'];
          expect(await save('Antigravity 위로 올리기')).toEqual({ order, disabled: [] });
          await expect.poll(names).toEqual(['Antigravity', 'Codex', 'Claude']);
          await dock.getByRole('textbox').fill('자연스럽게 보정해줘');
          await dock.locator('.lr-provider', { hasText: 'Antigravity' }).waitFor();
          expect(await save('Antigravity 사용', 'switch')).toEqual({ order, disabled: ['antigravity'] });
          await dock.getByText('Local Smart').waitFor();
          expect(await adapter.agentStatus!()).toMatchObject({
            order,
            disabled: ['antigravity'],
            active: 'smart',
          });
          await page.keyboard.press('Escape');
          await dock.waitFor({ state: 'hidden' });
          await page.keyboard.press('Meta+k');
          await toggle.click();
          await expect.poll(names).toEqual(['Antigravity', 'Codex', 'Claude']);
          expect(
            await panel.getByRole('switch', { name: 'Antigravity 사용' }).getAttribute('aria-checked'),
          ).toBe('false');
          expect(await save('기본 순서')).toEqual({
            order: ['codex', 'antigravity', 'claude'],
            disabled: [],
          });
          await expect.poll(names).toEqual(['Codex', 'Antigravity', 'Claude']);
          expect(await panel.getByRole('switch', { checked: true }).count()).toBe(3);
          await toggle.click();
          await panel.waitFor({ state: 'hidden' });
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
          expect(await page.locator('link[href*="pretendardvariable-dynamic-subset"]').count()).toBe(1);
          const typography = await page.evaluate(() => {
            const style = (selector: string, pseudo?: string) =>
              getComputedStyle(document.querySelector(selector)!, pseudo);
            return {
              font: style('.lr').fontFamily,
              smoothing: style('.lr').getPropertyValue('-webkit-font-smoothing'),
              weights: [
                '.lr-brand',
                '.lr-captions strong',
                '.lr-fixed b',
                '.lr-command-trigger',
                'header .lr-primary',
                '.lr-segment button[aria-pressed=true]',
                '.lr-segment button[aria-pressed=false]',
                '.lr-prompt input',
              ].map((selector) => style(selector).fontWeight),
              prompt: style('.lr-prompt input').fontSize,
              placeholder: style('.lr-prompt input', '::placeholder').fontSize,
              padding: style('.lr-prompt').paddingTop,
              stroke: style('.lr svg:not(.lr-curve)').strokeWidth,
            };
          });
          expect(typography).toEqual({
            font: expect.stringContaining('Pretendard Variable'),
            smoothing: 'antialiased',
            weights: ['600', '550', '500', '550', '550', '500', '400', '400'],
            prompt: '14px',
            placeholder: '13px',
            padding: '11px',
            stroke: '1.5px',
          });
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
          await toast.getByText('AI 응답을 받지 못해 기본 방식으로 적용했어요.', { exact: false }).waitFor();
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

it.skipIf(!chrome)(
  'shows accessible tooltips and lets users rename and undo from the strip and grid',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-names-'));
    try {
      await copyFile(
        new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url),
        join(cwd, 'sample.jpg'),
      );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        const state = await adapter.addVariant({ name: '아침' });
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(5000);
          await page.goto(server.url);
          for (const [rel, name, type] of [
            ['icon', 'favicon.svg', 'image/svg+xml'],
            ['icon', 'favicon.png', 'image/png'],
            ['apple-touch-icon', 'apple-touch-icon.png', 'image/png'],
          ]) {
            const href = await page
              .locator('link[rel="' + rel + '"][href$="' + name + '"]')
              .getAttribute('href');
            const response = await fetch(new URL(href!, server.url));
            expect(response.ok).toBe(true);
            expect(response.headers.get('content-type')).toContain(type);
          }
          const trigger = page.getByRole('button', { name: 'AI 채팅하기' });
          await trigger.waitFor();
          expect(await trigger.innerText()).toContain('⌘K');
          const tip = page.getByRole('tooltip');
          for (const [button, label] of [
            ['사진 목록', '사진 목록'],
            ['그리드', '그리드 비교 (G)'],
            ['실행 취소', '실행 취소 (⌘Z)'],
            ['기록', '적용된 기록'],
            ['다크 모드', '다크 모드'],
            ['내보내기', '내보내기'],
          ]) {
            const control = page.locator('header').getByRole('button', { name: button, exact: true });
            expect(await control.getAttribute('title')).toBeNull();
            await control.hover();
            expect(await tip.textContent()).toBe(label);
            expect(
              await tip.evaluate((el) => {
                const { x, y, right, bottom } = el.getBoundingClientRect();
                return x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight;
              }),
            ).toBe(true);
          }
          await page.getByRole('button', { name: '다크 모드' }).click();
          await page.getByRole('button', { name: '라이트 모드' }).hover();
          expect(await tip.textContent()).toBe('라이트 모드');
          await page.keyboard.press('Tab');
          expect(await tip.textContent()).toBe('언어 전환 (한국어 / English)');
          await page.keyboard.press('Escape');
          expect(await tip.count()).toBe(0);
          const tiles = page.locator('.lr-strip .lr-tile');
          const tile = tiles.nth(1);
          const input = page.getByRole('textbox', { name: '이름 바꾸기' });
          const startRename = async () => {
            await tile.click({ button: 'right' });
            await page.getByRole('menuitem', { name: '이름 바꾸기' }).click();
            expect(await input.inputValue()).toBe('아침');
            expect(
              await input.evaluate(
                (el: HTMLInputElement) => el.selectionStart === 0 && el.selectionEnd === el.value.length,
              ),
            ).toBe(true);
          };
          await startRename();
          await input.fill('취소');
          await input.press('Escape');
          await startRename();
          await input.fill('취소');
          await input.blur();
          for (const ignored of ['  ', ' 아침 ']) {
            await startRename();
            await input.fill(ignored);
            await input.press('Enter');
          }
          expect((await adapter.loadState()).historyCount).toBe(state.historyCount);
          await startRename();
          const longName = '이른 아침 창가에 비친 햇살과 그림자를 강조한 따뜻한 보정안';
          await input.fill('  ' + longName + '  ');
          await input.press('Enter');
          await tile.getByText(longName, { exact: true }).waitFor();
          expect(
            await tile.locator('span').evaluate((el) => {
              const style = getComputedStyle(el);
              return (
                style.whiteSpace === 'nowrap' &&
                style.textOverflow === 'ellipsis' &&
                el.scrollWidth > el.clientWidth
              );
            }),
          ).toBe(true);
          await tile.hover();
          expect(await tip.textContent()).toBe(longName);
          await page.keyboard.press('Control+z');
          await tile.getByText('아침', { exact: true }).waitFor();
          await page.keyboard.press('g');
          const grid = page.locator('.lr-grid button').nth(1);
          await grid.click({ button: 'right' });
          await page.getByRole('menuitem', { name: '이름 바꾸기' }).click();
          await input.fill('오후');
          await input.press('Enter');
          await grid.getByText('오후').waitFor();
          await page.keyboard.press('Control+z');
          await grid.getByText('아침').waitFor();
          expect((await adapter.loadState()).variants[0].name).toBe('아침');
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
  'places optical focus on the canvas, resets it in Pro and waits for consent before loading the depth pack',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-focus-'));
    try {
      await copyFile(
        new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url),
        join(cwd, 'sample.jpg'),
      );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        const state = await adapter.addVariant({ name: '오후' });
        const focus = async () => (await adapter.loadState()).variants[0].recipe.effects.focus;
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(6000);
          const loads: string[] = [];
          await page.route('**/api/focus/capabilities', (route) =>
            route.fulfill({ json: { nativeSubject: false, platform: 'linux' } }),
          );
          await page.route(/subject\.worker|transformers\.web|ort-wasm|huggingface\.co/, (route) => {
            loads.push(route.request().url());
            return route.abort();
          });
          await page.goto(server.url);
          const controls = page.locator('.lr-focus:visible');
          await controls.getByText('원형').click();
          await controls.getByLabel('배경 흐리기').fill('62');
          await controls.getByLabel('포커스 아웃(반전)').check();
          await controls.getByText('초점 위치 지정').click();
          await page.locator('.lr-reticle').waitFor();
          const frame = page.locator('.lr-frame');
          const box = (await frame.boundingBox())!;
          await frame.click({ position: { x: box.width / 4, y: box.height * 0.7 } });
          await page.locator('.lr-reticle').waitFor({ state: 'detached' });
          await expect.poll(focus).toMatchObject({
            mode: 'radial',
            amount: 62,
            invert: true,
            center: [expect.closeTo(0.25, 2), expect.closeTo(0.7, 2)],
          });
          await controls.getByLabel('보케 빛망울').fill('68');
          const toggle = controls.getByText('초점 영역 보기');
          await toggle.click();
          const overlay = page.locator('.lr-frame[data-overlay] canvas').nth(2);
          await overlay.waitFor();
          const alpha = await overlay.evaluate((c: HTMLCanvasElement) => {
            const ctx = c.getContext('2d')!;
            return [
              [0.25, 0.7],
              [0.95, 0.05],
            ].map(([x, y]) => ctx.getImageData(c.width * x, c.height * y, 1, 1).data[3]);
          });
          expect(alpha).toEqual([120, 0]);
          await toggle.click();
          await overlay.waitFor({ state: 'detached' });
          await controls.getByText('틸트').click();
          await page.getByRole('button', { name: '고급', exact: true }).click();
          await page.locator('summary').filter({ hasText: '포커스' }).click();
          await controls.getByLabel('경계 흐림').fill('50');
          await controls.getByLabel('반경').fill('0.42');
          await controls.getByText('중앙으로').click();
          await expect
            .poll(focus)
            .toMatchObject({ mode: 'tilt', feather: 50, radius: 0.42, center: [0.5, 0.5] });
          await controls.getByText('깊이', { exact: true }).click();
          await controls.getByText(/약 25MB/).waitFor();
          await controls.getByLabel('초점 범위').fill('18');
          await controls.getByText('초점 위치 지정').click();
          await frame.click({ position: { x: box.width * 0.67, y: box.height / 3 } });
          await expect.poll(focus).toMatchObject({
            mode: 'depth',
            center: [expect.closeTo(0.67, 2), expect.closeTo(1 / 3, 2)],
            focusDepth: null,
            focalRange: 18,
            bokeh: 68,
            maskRef: 'depth-' + state.activePhotoId,
          });
          await controls.getByText('피사체', { exact: true }).click();
          await controls.getByText('다운로드 후 적용').waitFor();
          expect(loads).toEqual([]);
          await page.locator('.lr-language').click();
          await page.getByRole('button', { name: 'Chat with AI' }).waitFor();
          await controls.getByText('Download & apply').click();
          await controls
            .locator('[data-status="error"]')
            .getByText(/Radial or Tilt/)
            .waitFor();
          expect(loads[0]).toContain('subject.worker');

          // A mask supplied after the fallback preview must invalidate the worker frame.
          await expect
            .poll(focus)
            .toMatchObject({ mode: 'subject', maskRef: 'depth-' + state.activePhotoId });
          const encoded = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 20;
            canvas.height = 1;
            const ctx = canvas.getContext('2d')!;
            ctx.fillRect(0, 0, 10, 1);
            ctx.fillStyle = 'white';
            ctx.fillRect(10, 0, 10, 1);
            return canvas.toDataURL().split(',')[1];
          });
          await adapter.saveSubjectMask!(
            'depth-' + state.activePhotoId,
            new Blob([Uint8Array.from(Buffer.from(encoded, 'base64'))], { type: 'image/png' }),
          );
          const raw = await decodeImageFile(join(cwd, 'sample.jpg'));
          const recipe = (await adapter.loadState()).variants[0].recipe;
          const expected = renderRgba8(raw.data, raw.width, raw.height, recipe, {
            subjectMask: { width: 20, height: 1, data: new Uint8Array(20).fill(255, 10) },
          });
          const hash = createHash('sha256').update(expected.data).digest('hex');
          await controls.getByRole('button', { name: 'Retry' }).click();
          await expect.poll(() => previewHash(page), { timeout: 6000 }).toBe(hash);
          await controls.getByText('Pick focus point').click();
          await frame.click({ position: { x: box.width * 0.25, y: box.height * 0.5 } });
          await expect
            .poll(focus)
            .toMatchObject({ mode: 'subject', center: [expect.closeTo(0.25, 2), expect.closeTo(0.5, 2)] });
          await expect.poll(() => previewHash(page)).not.toBe(hash);
          expect(loads).toHaveLength(1);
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

it.skipIf(!chrome || process.platform !== 'darwin')(
  'reselects a native subject on a cropped canvas without requesting a depth download',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-vision-studio-'));
    try {
      await copyFile(
        new URL('../../../apps/web/public/samples/food.jpg', import.meta.url),
        join(cwd, 'food.jpg'),
      );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        const state = await adapter.addVariant({ name: '음식' });
        const active = state.variants[0];
        await adapter.updateVariant(active.id, { recipe: { geometry: { crop: { x: 0.25, w: 0.5 } } } });
        const getFocus = async () => (await adapter.loadState()).variants[0].recipe.effects.focus;
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          const requests: string[] = [];
          page.on('request', (r) => requests.push(r.url()));
          await page.goto(server.url);
          const controls = page.locator('.lr-focus:visible');
          await controls.getByText('피사체', { exact: true }).click();
          await expect
            .poll(getFocus, { timeout: 15000 })
            .toMatchObject({ mode: 'subject', maskRef: expect.stringMatching(/^vision-/) });
          const first = (await getFocus()).maskRef!;
          await controls.getByText('초점 위치 지정').click();
          const frame = page.locator('.lr-frame');
          await frame.locator('.lr-reticle').waitFor();
          const box = (await frame.boundingBox())!;
          await frame.click({ position: { x: box.width * 0.3, y: box.height * 0.6 } });
          await expect.poll(getFocus, { timeout: 6000 }).toMatchObject({
            mode: 'subject',
            center: [expect.closeTo(0.4, 2), expect.closeTo(0.6, 2)],
            maskRef: expect.stringMatching(/^vision-/),
          });
          const next = (await getFocus()).maskRef!;
          expect(next).not.toBe(first);
          expect(await adapter.loadSubjectMask!(first)).toBeTruthy();
          expect(await adapter.loadSubjectMask!(next)).toBeTruthy();
          expect(requests.filter((url) => url.endsWith('/extract'))).toHaveLength(2);
          expect(requests.some((url) => /subject\.worker|huggingface\.co/.test(url))).toBe(false);
          expect(await controls.getByText('다운로드 후 적용').count()).toBe(0);
          await controls.getByText('깊이', { exact: true }).click();
          await controls.getByText('다운로드 후 적용').waitFor({ timeout: 5000 });
          // Simulate a cached Depth Anything PNG at a different resolution from
          // the actual Vision matte. The renderer must use both after a retap.
          const depthRef = 'depth-' + state.activePhotoId;
          const gradient = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 256;
            canvas.height = 1;
            const ctx = canvas.getContext('2d')!;
            for (let x = 0; x < 256; x++) {
              ctx.fillStyle = 'rgb(' + [x, x, x].join(',') + ')';
              ctx.fillRect(x, 0, 1, 1);
            }
            return canvas.toDataURL().split(',')[1];
          });
          await adapter.saveSubjectMask!(
            depthRef,
            new Blob([Uint8Array.from(Buffer.from(gradient, 'base64'))], { type: 'image/png' }),
          );
          await controls.getByText('피사체', { exact: true }).click();
          await expect
            .poll(getFocus, { timeout: 6000 })
            .toMatchObject({ mode: 'subject', maskRef: next, depthRef, amount: 26 });
          const matte = await decodeImageFile(join(cwd, '.lookroom', 'masks', next + '.png'));
          const proxy = (await adapter.loadProxy(state.activePhotoId!)) as Blob;
          const proxyPath = join(cwd, 'proxy.png');
          await writeFile(proxyPath, new Uint8Array(await proxy.arrayBuffer()));
          const raw = await decodeImageFile(proxyPath);
          const recipe = (await adapter.loadState()).variants[0].recipe;
          const expected = renderRgba8(raw.data, raw.width, raw.height, recipe, {
            subjectMask: {
              width: matte.width,
              height: matte.height,
              data: matte.data.filter((_, i) => i % 4 === 0),
            },
            depthMap: { width: 256, height: 1, data: Uint8Array.from({ length: 256 }, (_, x) => x) },
          });
          const hash = createHash('sha256').update(expected.data).digest('hex');
          await expect.poll(() => previewHash(page), { timeout: 6000 }).toBe(hash);
          expect(requests.some((url) => /subject\.worker|huggingface\.co/.test(url))).toBe(false);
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
  45000,
);

it.skipIf(!chrome)(
  'selects only editable strip tiles and undoes bulk actions and instant commands in one step',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-selection-'));
    try {
      for (const name of ['a.jpg', 'b.jpg'])
        await copyFile(
          new URL('../../../docs/assets/before-after-ui-reference.jpg', import.meta.url),
          join(cwd, name),
        );
      expect(await runCli(['init', '--cwd', cwd], { stdout: () => {}, stderr: console.error })).toBe(0);
      const server = await createStudioServer({ cwd, port: 0, agentPath: '' });
      try {
        const adapter = createLocalStudioAdapter(server.url);
        await adapter.addVariant({ name: 'A' });
        const browser = await chromium.launch({ executablePath: chrome });
        try {
          const page = await browser.newPage();
          page.setDefaultTimeout(6000);
          const errors: Error[] = [];
          page.on('pageerror', (e) => errors.push(e));
          await page.goto(server.url);
          const footer = page.locator('footer');
          const button = (name: string) => footer.getByRole('button', { name, exact: true });
          const tiles = page.locator('.lr-strip .lr-tile');
          const selected = page.locator('.lr-strip .lr-tile[aria-pressed=true]');
          const count = (n: number) => footer.getByText(n + '개 선택됨').waitFor();
          await tiles.nth(1).waitFor();
          expect(await button('선택').count()).toBe(0);
          await adapter.addVariant({ name: 'B' });
          await button('선택').waitFor();
          const before = await adapter.addVariant({ name: 'C' });
          await tiles.nth(3).waitFor();
          const top = (await tiles.first().boundingBox())!.y;
          await button('선택').click();
          expect(await button('삭제').isDisabled()).toBe(true);
          expect(await tiles.first().isDisabled()).toBe(true);
          expect(await tiles.first().locator('.lr-variant-check').count()).toBe(0);
          expect(await tiles.locator('.lr-variant-check').count()).toBe(3);
          expect((await tiles.first().boundingBox())!.y).toBeCloseTo(top, 0);
          await tiles.nth(1).locator('.lr-variant-check').click();
          await tiles.nth(3).click();
          await count(2);
          expect(await selected.allTextContents()).toEqual(['A', 'C']);
          await button('삭제').click();
          await tiles.nth(2).waitFor({ state: 'detached' });
          expect(await tiles.allTextContents()).toEqual(['원본', 'B']);
          expect((await adapter.loadState()).historyCount).toBe(before.historyCount + 1);
          await page.keyboard.press('Meta+z');
          await tiles.nth(3).waitFor();
          expect((await adapter.loadState()).variants).toEqual(before.variants);
          await page.keyboard.press('Meta+Shift+z');
          await tiles.nth(2).waitFor({ state: 'detached' });
          await page.keyboard.press('Meta+z');
          await tiles.nth(3).waitFor();
          await tiles.nth(1).click({ modifiers: ['Meta'] });
          await count(1);
          await tiles.nth(3).click({ modifiers: ['Shift'] });
          await count(3);
          expect(await selected.allTextContents()).toEqual(['A', 'B', 'C']);
          await tiles.nth(2).click({ modifiers: ['ControlOrMeta'] });
          await count(2);
          await page.keyboard.press('Escape');
          await button('선택').waitFor();
          await tiles.nth(2).click({ modifiers: ['Shift'] });
          await count(2);
          expect(await selected.allTextContents()).toEqual(['B', 'C']);
          await tiles.nth(2).click({ button: 'right' });
          await page.getByRole('menu').waitFor();
          expect(await page.getByRole('menuitem').allTextContents()).toEqual(['이름 바꾸기', '복제', '삭제']);
          await page.getByRole('menuitem', { name: '이름 바꾸기' }).click();
          await page.locator('.lr-rename').waitFor();
          await button('선택').waitFor();
          await page.keyboard.press('Escape');
          for (const key of ['Backspace', 'Delete']) {
            await button('선택').click();
            await button('전체 선택').click();
            await count(3);
            await page.keyboard.press(key);
            await tiles.nth(1).waitFor({ state: 'detached' });
            await page.keyboard.press('Meta+z');
            await tiles.nth(3).waitFor();
          }
          await page.keyboard.press('Meta+k');
          const input = page.locator('.lr-prompt input');
          await input.fill('보정안 모두 삭제');
          await page.locator('.lr-route[data-instant=true]').waitFor();
          await input.press('Enter');
          await tiles.nth(1).waitFor({ state: 'detached' });
          await page.locator('.lr-command-toast').getByText('되돌리기').click();
          await tiles.nth(3).waitFor();
          expect((await adapter.loadState()).variants).toEqual(before.variants);
          await button('선택').click();
          await tiles.nth(1).click();
          await page.keyboard.press('Meta+k');
          await input.fill('이 보정안만 남기고 삭제!');
          await input.press('Backspace');
          await page.locator('.lr-route[data-instant=true]').waitFor();
          await count(1);
          await input.press('Enter');
          await tiles.nth(2).waitFor({ state: 'detached' });
          expect(await tiles.allTextContents()).toEqual(['원본', 'C']);
          await page.keyboard.press('Meta+z');
          await tiles.nth(3).waitFor();
          expect((await adapter.loadState()).variants).toEqual(before.variants);
          await button('선택').click();
          await button('전체 선택').click();
          await adapter.deleteVariant(before.variants[0].id);
          await button('선택').waitFor();
          await button('선택').click();
          await tiles.nth(1).click();
          await page.locator('.lr-film .lr-tile').nth(1).click();
          await tiles.nth(1).waitFor({ state: 'detached' });
          expect(await button('삭제').count()).toBe(0);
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
