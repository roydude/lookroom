import { clamp, clampRecipe, type Recipe } from '@lookroom/core';
export function mood(base: Recipe, x: number, y: number) {
  const r = structuredClone(base);
  r.color.temperature += Math.round(x * 32);
  r.light.exposure = Number((r.light.exposure + y * 0.85).toFixed(2));
  r.light.shadows += Math.round(y * 36);
  r.light.contrast -= Math.round(y * 16);
  return clampRecipe(r);
}
export const actions = ['yellowLess', 'lift', 'food', 'filmFeel', 'level'] as const;
export function nudge(recipe: Recipe, key: (typeof actions)[number]) {
  const r = structuredClone(recipe);
  switch (key) {
    case 'yellowLess':
      r.hsl.yellow.s -= 10;
      r.color.temperature -= 3;
      break;
    case 'lift':
      r.light.shadows += 15;
      break;
    case 'food':
      r.hsl.orange.s += 8;
      r.detail.texture += 5;
      break;
    case 'filmFeel':
      r.effects.grain.amount += 10;
      r.curves.luma[0][1] += 0.02;
      break;
    case 'level':
      r.geometry.straighten = r.geometry.straighten ? 0 : 0.5;
      break;
  }
  return clampRecipe(r);
}
export function splitKey(key: string, split: number, shift: boolean) {
  const step = shift ? 0.1 : 0.02;
  if (key === 'Home') return 1;
  if (key === 'End') return 0;
  if (key === 'ArrowLeft' || key === 'ArrowRight')
    return clamp(+(split + (key === 'ArrowLeft' ? -step : step)).toFixed(4), 0, 1);
}
export function shortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
  tag: string,
) {
  if (/^(INPUT|TEXTAREA|SELECT)$/i.test(tag) || e.altKey) return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === 'k' && !e.shiftKey) return 'command';
  if (e.metaKey || e.ctrlKey)
    return key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'e' ? 'export' : undefined;
  if (key === ' ' || key === '\\') return 'hold';
  if (key === 'g' || key === 'c' || /^[1-6]$/.test(key)) return key;
}
