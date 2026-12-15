import { it, expect } from 'vitest';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDefaultRecipe, mergeRecipe, parseCubeLut } from '@lookroom/core';
import { renderRgba8, applyRecipeToFloat32RGBA } from '@lookroom/engine';
import { scenes, fixture } from './fixtures.js';
const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const cubeText = readFileSync(path('../../registry/luts/fuji-fresh.cube'), 'utf8');
const lut = parseCubeLut(cubeText);
const complex = mergeRecipe(createDefaultRecipe(), {
  light: { exposure: 0.18, contrast: 9, shadows: 29, highlights: -22, blacks: -2, whites: 5 },
  color: { temperature: -6, tint: 5, vibrance: 19, saturation: -4 },
  hsl: { red: { s: 12 }, orange: { h: -6, l: 7 }, green: { s: -20 }, blue: { s: 10 } },
  curves: {
    luma: [
      [0, 0.02],
      [0.3, 0.34],
      [1, 0.96],
    ],
    red: [
      [0, 0],
      [0.48, 0.53],
      [1, 1],
    ],
  },
  colorGrading: {
    shadows: { hue: 196, sat: 6 },
    midtones: { hue: 35, sat: 5 },
    highlights: { hue: 50, sat: 5 },
  },
  effects: { grain: { amount: 20, seed: 19 }, vignette: { amount: -22 } },
  detail: { dehaze: 9, sharpening: 14, texture: 12, clarity: 7 },
  amount: 0.83,
  lut: { src: 'fuji-fresh.cube', intensity: 0.44 },
});
const subjectMask = {
  width: 32,
  height: 22,
  data: Uint8Array.from({ length: 32 * 22 }, (_, p) =>
    Math.max(0, 255 - 3 * (((p % 32) - 12) ** 2 + (Math.floor(p / 32) - 10) ** 2)),
  ),
};
const depthMap = {
  width: 48,
  height: 33,
  data: Uint8Array.from({ length: 48 * 33 }, (_, p) => Math.round((255 * (p % 48)) / 47)),
};
const optionsFor = (recipe: typeof complex) => ({
  lut,
  depthMap: recipe.effects.focus.depthRef ? depthMap : undefined,
  subjectMask: ['subject', 'depth'].includes(recipe.effects.focus.mode) ? subjectMask : undefined,
});
const recipes = [
  mergeRecipe(complex, {
    effects: {
      focus: {
        mode: 'subject',
        amount: 35,
        maskRef: 'vision-test-a',
        depthRef: 'depth-test',
        focalRange: 36,
      },
    },
    geometry: { straighten: 5, crop: { aspect: '3:2' } },
  }),
  mergeRecipe(complex, { effects: { focus: { mode: 'radial', amount: 45, center: [0.3, 0.7] } } }),
  mergeRecipe(complex, { effects: { focus: { mode: 'tilt', amount: 65, invert: true } } }),
  mergeRecipe(complex, {
    effects: { focus: { mode: 'subject', amount: 78, maskRef: 'subject-test' } },
    geometry: { straighten: -7, crop: { aspect: '4:5' } },
  }),
  mergeRecipe(complex, {
    effects: {
      focus: {
        mode: 'depth',
        amount: 96,
        center: [0.25, 0.5],
        focalRange: 10,
        bokeh: 100,
        maskRef: 'depth-test',
      },
    },
  }),
  mergeRecipe(complex, {
    effects: {
      focus: { mode: 'depth', amount: 58, focusDepth: 0.33, bokeh: 0, invert: true, maskRef: 'depth-test' },
    },
    geometry: { straighten: 12, crop: { aspect: '1:1' } },
  }),
  complex,
  mergeRecipe(complex, {
    geometry: { straighten: -7, crop: { aspect: '4:5' } },
    effects: { grain: { seed: 817 } },
    hsl: { aqua: { h: 15 }, purple: { l: 8 } },
    amount: 1.24,
  }),
];
const chrome =
  process.env.CHROME_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((p) => existsSync(p));
it('repeats Float32 results bit for bit with geometry and seeded effects', () => {
  for (const scene of scenes)
    for (const recipe of recipes) {
      const { data, width, height } = fixture(scene);
      const input = Float32Array.from(data, (x) => x / 255);
      const run = () => applyRecipeToFloat32RGBA(input, width, height, recipe, optionsFor(recipe)).rgba;
      const a = run(),
        b = run();
      expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
      const quantized = Buffer.from(a.map((v) => Math.round(v * 255)));
      expect(
        quantized.equals(Buffer.from(renderRgba8(data, width, height, recipe, optionsFor(recipe)).data)),
      ).toBe(true);
      expect(a.every((x) => x >= 0 && x <= 1)).toBe(true);
    }
});
it.skipIf(!chrome)(
  'matches Node RGBA bytes in a real browser worker (max ΔE = 0)',
  async () => {
    const bundle = await build({
      entryPoints: [path('../src/browser.ts')],
      bundle: true,
      platform: 'browser',
      format: 'iife',
      globalName: 'engine',
      write: false,
      alias: { '@lookroom/core': path('../../core/src/index.ts') },
    });
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      const worker = await page.evaluateHandle((js) => {
        const handler = `
          self.onmessage = ({data: {source, recipe, options}}) => {
            const proxy = engine.downscaleImageData(source, 64);
            if (proxy.width !== 64 || proxy.height !== 44) throw new Error('Unexpected proxy dimensions');
            self.postMessage(engine.applyRecipeToImageData(source, recipe, options));
          };
        `;
        const url = URL.createObjectURL(new Blob([js, handler], { type: 'text/javascript' }));
        return new Worker(url);
      }, bundle.outputFiles[0].text);
      const cube = await page.evaluateHandle((cube) => ({ ...cube, data: Float32Array.from(cube.data) }), {
        ...lut,
        data: [...lut.data],
      });
      let pixels = 0;
      for (const scene of scenes)
        for (const recipe of recipes) {
          // The larger masked fixture also covers reduction and bilinear upsampling.
          const { data, width, height } = optionsFor(recipe).subjectMask
            ? fixture(scene, 384, 264)
            : fixture(scene);
          const float = applyRecipeToFloat32RGBA(
            Float32Array.from(data, (v) => v / 255),
            width,
            height,
            recipe,
            optionsFor(recipe),
          );
          const node = {
            width: float.width,
            height: float.height,
            data: Buffer.from(float.rgba.map((v) => Math.round(v * 255))),
          };
          const browserImage = await page.evaluate(
            async ({ worker, data, width, height, recipe, cube, mask, depth }) => {
              const source = new ImageData(
                Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0)),
                width,
                height,
              );
              const subjectMask = { ...mask, data: Uint8Array.from(mask.data) };
              // Exercise both the legacy LUT argument and the options API.
              const depthMap = recipe.effects.focus.depthRef
                ? { ...depth, data: Uint8Array.from(depth.data) }
                : undefined;
              const options =
                recipe.effects.focus.mode === 'off' ? cube : { lut: cube, subjectMask, depthMap };
              const result = await new Promise<ImageData>((resolve, reject) => {
                worker.onmessage = ({ data }) => resolve(data);
                worker.onerror = (e) => reject(new Error(e.message));
                worker.postMessage({ source, recipe, options });
              });
              let raw = '';
              for (let i = 0; i < result.data.length; i += 8192)
                raw += String.fromCharCode(...result.data.subarray(i, i + 8192));
              return { width: result.width, height: result.height, bytes: btoa(raw) };
            },
            {
              worker,
              data: Buffer.from(data).toString('base64'),
              width,
              height,
              recipe,
              cube,
              depth: { ...depthMap, data: [...depthMap.data] },
              mask: { ...subjectMask, data: [...subjectMask.data] },
            },
          );
          expect([browserImage.width, browserImage.height]).toEqual([node.width, node.height]);
          // Exact sRGB equality implies identical Lab coordinates, hence zero ΔE for every pixel.
          expect(Buffer.from(browserImage.bytes, 'base64').equals(Buffer.from(node.data)), scene).toBe(true);
          pixels += node.width * node.height;
        }
      await worker.evaluate((w) => w.terminate());
      console.log(
        browser.version(),
        scenes.length + ' scenes × ' + recipes.length + ' recipes, ' + pixels + ' pixels, max ΔE = 0.0',
      );
    } finally {
      await browser.close();
    }
  },
  30000,
);
