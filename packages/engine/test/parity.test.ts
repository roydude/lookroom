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
const recipes = [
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
      const run = () => applyRecipeToFloat32RGBA(input, width, height, recipe, { lut }).rgba;
      const a = run(),
        b = run();
      expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
      const quantized = Buffer.from(a.map((v) => Math.round(v * 255)));
      expect(quantized.equals(Buffer.from(renderRgba8(data, width, height, recipe, { lut }).data))).toBe(
        true,
      );
      expect(a.every((x) => x >= 0 && x <= 1)).toBe(true);
    }
});
it.skipIf(!chrome)(
  'matches Node RGBA bytes in a real browser (max ΔE = 0)',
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
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      let pixels = 0;
      for (const scene of scenes)
        for (const recipe of recipes) {
          const { data, width, height } = fixture(scene);
          const float = applyRecipeToFloat32RGBA(
            Float32Array.from(data, (v) => v / 255),
            width,
            height,
            recipe,
            { lut },
          );
          const node = {
            width: float.width,
            height: float.height,
            data: Buffer.from(float.rgba.map((v) => Math.round(v * 255))),
          };
          const browserImage = await page.evaluate(
            ({ data, width, height, recipe, cube }) => {
              const engine = (window as unknown as { engine: typeof import('@lookroom/engine/browser') })
                .engine;
              const source = new ImageData(new Uint8ClampedArray(data), width, height);
              const proxy = engine.downscaleImageData(source, 64);
              if (proxy.width !== 64 || proxy.height !== 44) throw new Error('Unexpected proxy dimensions');
              const result = engine.applyRecipeToImageData(source, recipe, {
                ...cube,
                data: Float32Array.from(cube.data),
              });
              return {
                width: result.width,
                height: result.height,
                bytes: btoa(String.fromCharCode(...result.data)),
              };
            },
            { data: [...data], width, height, recipe, cube: { ...lut, data: [...lut.data] } },
          );
          expect([browserImage.width, browserImage.height]).toEqual([node.width, node.height]);
          // Exact sRGB equality implies identical Lab coordinates, hence zero ΔE for every pixel.
          expect(Buffer.from(browserImage.bytes, 'base64').equals(Buffer.from(node.data)), scene).toBe(true);
          pixels += node.width * node.height;
        }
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
