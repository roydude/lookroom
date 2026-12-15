import { createDefaultRecipe, mergeRecipe, validateRecipe, type Recipe } from '@lookroom/core';
import { luts } from '@lookroom/registry';
import { strToU8, strFromU8 } from 'fflate';

export function encodeRecipe(recipe: Recipe) {
  const defaults = createDefaultRecipe();
  const portableRecipe = validateRecipe(recipe);
  portableRecipe.effects.focus.maskRef = null;
  portableRecipe.effects.focus.depthRef = null;
  // Keep arrays and changed groups intact, omitting unchanged v1 defaults.
  const patch = Object.fromEntries(
    Object.entries(portableRecipe).filter(
      ([key, value]) =>
        ['id', 'name', 'version'].includes(key) ||
        JSON.stringify(value) !== JSON.stringify(defaults[key as keyof Recipe]),
    ),
  );
  const binary = strFromU8(strToU8(JSON.stringify({ v: 1, patch })), true);
  return '#recipe=' + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function decodeRecipe(hash: string) {
  if (!/^#recipe=[\w-]+$/.test(hash) || hash.length > 131072) return null;
  try {
    const binary = atob(hash.slice(8).replaceAll('-', '+').replaceAll('_', '/'));
    const data = JSON.parse(strFromU8(strToU8(binary, true)));
    if (data.v === 1 && data.patch?.version === '1.0' && data.patch.id && data.patch.name) {
      return mergeRecipe(createDefaultRecipe(), data.patch);
    }
    return validateRecipe(data);
  } catch {
    return null;
  }
}
export function portable(recipe: Recipe) {
  return !recipe.lut.src || luts.some((l) => l.src === recipe.lut.src);
}
