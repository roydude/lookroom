import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { channels, curves, wheels, createDefaultRecipe, clampRecipe, type Recipe } from './recipe.js';
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const curveKey = (c: string) => 'ToneCurvePV2012' + (c === 'luma' ? '' : cap(c));
type NumericMap = Record<string, number>;
function mapFields(
  r: Recipe,
  field: (key: string, group: NumericMap, property: string, ...aliases: string[]) => void,
) {
  for (const k of Object.keys(r.light)) field(cap(k) + '2012', r.light, k);
  for (const k of ['vibrance', 'saturation']) field(cap(k), r.color, k);
  field('IncrementalTemperature', r.color, 'temperature');
  field('IncrementalTint', r.color, 'tint', 'Tint');
  for (const c of channels)
    for (const [p, name] of Object.entries({ h: 'Hue', s: 'Saturation', l: 'Luminance' }))
      field(name + 'Adjustment' + cap(c), r.hsl[c], p);
  for (const [p, name] of Object.entries({
    texture: 'Texture',
    clarity: 'Clarity2012',
    dehaze: 'Dehaze',
    sharpening: 'Sharpness',
  }))
    field(name, r.detail, p);
  for (const p of ['amount', 'size']) field('Grain' + cap(p), r.effects.grain, p);
  for (const p of ['amount', 'midpoint', 'feather'])
    field('PostCropVignette' + cap(p), r.effects.vignette, p);
  for (const w of wheels) {
    const key = w === 'midtones' ? 'Midtone' : w === 'shadows' ? 'Shadow' : 'Highlight';
    for (const [p, suffix] of Object.entries({ hue: 'Hue', sat: 'Sat', lum: 'Lum' })) {
      const modern = 'ColorGrade' + key + suffix;
      const legacy = 'SplitToning' + key + (p === 'sat' ? 'Saturation' : suffix);
      const split = w !== 'midtones' && p !== 'lum';
      field(
        split ? legacy : modern,
        r.colorGrading[w],
        p,
        split ? modern : legacy,
        'ColorGrade' + key + (p === 'sat' ? 'Saturation' : p === 'lum' ? 'Luminance' : 'Hue'),
      );
    }
  }
}
export function xmpToRecipe(xml: string) {
  if (/<!DOCTYPE/i.test(xml) || XMLValidator.validate(xml) !== true) throw new Error('Invalid XMP');
  const root = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseTagValue: false,
  }).parse(xml);
  const rdf = (root['x:xmpmeta'] ?? root)['rdf:RDF'];
  const descriptions = rdf?.['rdf:Description'] ?? root['rdf:Description'];
  const d = [descriptions].flat().find((item) => item && Object.keys(item).some((k) => k.startsWith('crs:')));
  if (!d) throw new Error('Missing Camera Raw settings');
  const r = createDefaultRecipe();
  r.id = 'xmp';
  r.reference.source = 'lightroom:xmp';
  const name = d['crs:Name'];
  r.name = (typeof name === 'string' ? name : name?.['rdf:Alt']?.['rdf:li']?.['#text']) || 'Lightroom';
  const get = (k: string) => d['crs:' + k];
  // Kelvin on raw images is absolute. Use 5500 K as the neutral reference for relative edits.
  if (get('Temperature') != null) r.color.temperature = (Number(get('Temperature')) - 5500) / 50;
  mapFields(r, (key, group, p, ...aliases) => {
    const value = [key, ...aliases].map(get).find((v) => v != null);
    if (value != null) group[p] = Number(value);
  });
  for (const c of curves) {
    const value = get(curveKey(c));
    if (value == null) continue;
    const items = value?.['rdf:Seq']?.['rdf:li'] ?? String(value).split(/;|(?<=\d)\s+(?=\d+\s*,)/);
    r.curves[c] = [items].flat().map(
      (s) =>
        String(s)
          .trim()
          .split(/\s*,\s*|\s+/)
          .map((n) => Number(n) / 255) as [number, number],
    );
  }
  return clampRecipe(r);
}
export function recipeToXmp(recipe: Recipe) {
  const attrs: string[] = [];
  mapFields(recipe, (key, group, p) => attrs.push('crs:' + key + '="' + group[p] + '"'));
  const name = recipe.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const sequences = curves.map((c) => {
    const key = curveKey(c);
    const points = new Map(recipe.curves[c].map(([x, y]) => [Math.round(x * 255), Math.round(y * 255)]));
    if (points.size < 2) throw new Error('Curve cannot be represented at XMP precision');
    return (
      '<crs:' +
      key +
      '><rdf:Seq>' +
      Array.from(points, ([x, y]) => '<rdf:li>' + x + ', ' + y + '</rdf:li>').join('') +
      '</rdf:Seq></crs:' +
      key +
      '>'
    );
  });
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
crs:PresetType="Normal" crs:ProcessVersion="11.0" crs:HasSettings="True" crs:ToneCurveName2012="Custom"
${attrs.join('\n')}>
<crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${name}</rdf:li></rdf:Alt></crs:Name>
${sequences.join('\n')}
</rdf:Description></rdf:RDF></x:xmpmeta>`;
}
