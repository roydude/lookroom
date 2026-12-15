import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import {
  getCapabilities,
  validateRecipe,
  createDefaultRecipe,
  mergeRecipe,
  summarizeRecipeChips,
  diffRecipes,
  recipeSchema,
  type CubeLut,
} from '@lookroom/core';
import { renderImageFile, renderCompareSheet, type SubjectMask } from '@lookroom/engine';
import { getCatalogItem } from '@lookroom/registry';
import { recipeForPhoto } from './contract.js';
import { focusMapsFor } from './masks.js';
import { analyze, report, batch, convert, items, lutFor, exportSchema, guardOutputs } from './media.js';
import {
  atomic,
  discover,
  folder,
  statePath,
  initialize,
  readState,
  history,
  mutate,
  photo,
  makeVariant,
  register,
  rewind,
  selection,
  current,
} from './workspace.js';
import { studioBundle } from './studio.js';
import { launch } from './launch.js';
export { createStudioServer, type StudioOptions } from './studio.js';
export type * from './contract.js';
export { hasNativeAppleVision, extractAppleVisionMask } from './vision.js';
function flags<K extends string, T extends 'string' | 'boolean'>(type: T, ...keys: K[]) {
  return Object.fromEntries(keys.map((k) => [k, { type }])) as Record<K, { type: T }>;
}
const options = {
  ...flags(
    'string',
    'cwd',
    'locale',
    'query',
    'category',
    'kind',
    'dir',
    'recipe',
    'recipes',
    'out',
    'who',
    'port',
    'host',
    'since',
    'target',
    'width',
    'thumbnail',
    'quality',
    'reference',
    'from',
    'to',
    'in',
    'size',
  ),
  ...flags(
    'boolean',
    'help',
    'json',
    'plan',
    'background',
    'no-open',
    'context',
    'sync-exposure',
    'keep-gps',
  ),
};
const help =
  'lookroom init [dir] | doctor | capabilities | analyze <images...> | catalog | add <id> | apply <image> --recipe <file> | compare <image> --recipes <file> | studio | history [begin|undo|redo] | export <images...> --recipe <file> | convert --from <format> --to <format> --in <file> | mcp  [--cwd <dir>] [--json]';
const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const variantsSchema = z
  .array(
    z.union([
      recipeSchema,
      z.object({
        recipe: recipeSchema,
        name: z.string().optional(),
        label: z.string().optional(),
        id: z.string().optional(),
      }),
    ]),
  )
  .min(3)
  .max(6);
export async function execute(args: string[], base = process.cwd()): Promise<Record<string, unknown>> {
  const parsed = parseArgs({ args, options, allowPositionals: true });
  const [command, ...rest] = parsed.positionals;
  const o = parsed.values;
  const cwd = resolve(base, o.cwd ?? '.'),
    root = discover(cwd),
    path = (value: string) => resolve(cwd, value);
  function required(value: string | undefined, key: string) {
    if (!value) throw Error('Missing ' + key);
    return value;
  }
  const input = () => path(required(rest[0], 'image'));
  const who = z
      .string()
      .min(1)
      .parse(o.who ?? 'agent'),
    locale = z.enum(['ko', 'en']).parse(o.locale ?? 'ko');
  if (o.help || !command) return { help };
  const positionalLimit: Record<string, number> = {
    init: 1,
    doctor: 0,
    capabilities: 0,
    catalog: 0,
    add: 1,
    apply: 1,
    compare: 1,
    studio: 0,
    history: 1,
    convert: 0,
    mcp: 0,
  };
  if (rest.length > positionalLimit[command])
    throw Error('Unexpected argument: ' + rest[positionalLimit[command]]);
  switch (command) {
    case 'init': {
      const dir = path(rest[0] ?? '.');
      const state = await initialize(dir);
      return {
        workspace: folder(dir),
        photoCount: state.photos.length,
        photos: state.photos.map(({ id, path, name }) => ({ id, path, name })),
      };
    }
    case 'doctor': {
      const node = Number(process.versions.node.split('.')[0]);
      const found = existsSync(statePath(root));
      return {
        node: { version: process.version, supported: node >= 22 },
        engine: { available: typeof renderImageFile === 'function' },
        sharp: {
          version: sharp.versions.sharp,
          libvips: sharp.versions.vips,
          formats: Object.keys(sharp.format).filter(
            (k) => sharp.format[k as keyof typeof sharp.format].input.buffer,
          ),
        },
        workspace: {
          path: folder(root),
          initialized: found,
          photoCount: found ? (await readState(root)).photos.length : 0,
        },
        studio: { available: !!studioBundle(), path: studioBundle() },
      };
    }
    case 'capabilities':
      return {
        ...getCapabilities(),
        exportTargets: ['naver-blog', 'instagram', 'original'],
        categories: [...new Set((await items(root)).map((i) => i.category))],
      };
    case 'analyze': {
      input();
      const photos: ReturnType<typeof report>[] = [];
      for (const name of rest) {
        const file = path(name);
        photos.push(report(file, await analyze(file), o.query));
      }
      if (existsSync(statePath(root)))
        await mutate(root, (s) => {
          for (const {
            path,
            summary,
            recommendedPresets,
            matchedReferences,
            starterRecipe,
            ...analysis
          } of photos) {
            const p = photo(s, path);
            p.analysis = analysis;
            delete p.error;
          }
        });
      return { photos, summary: photos.map((p) => basename(p.path) + ' — ' + p.summary[locale]).join('\n') };
    }
    case 'catalog':
      return {
        items: await items(root, o.query, o.category, z.enum(['preset', 'lut']).optional().parse(o.kind)),
      };
    case 'add': {
      const item = getCatalogItem(required(rest[0], 'id').replace(/^presets\//, ''));
      if (!item) throw Error('Unknown catalog item');
      const dir = o.dir ? path(o.dir) : root;
      if (!existsSync(statePath(dir))) await initialize(dir);
      const file = join(folder(dir), 'presets', item.id + (item.kind === 'preset' ? '.json' : '.cube'));
      await writeFile(
        file,
        item.kind === 'preset' ? JSON.stringify(item.recipe, null, 2) : await readFile(item.url),
        { flag: 'wx' },
      );
      return { id: item.id, path: file };
    }
    case 'apply': {
      const file = input(),
        recipe = validateRecipe(await readJson(path(required(o.recipe, '--recipe'))));
      const s = o.plan && !existsSync(statePath(root)) ? undefined : await readState(root);
      const p = s?.photos.find((p) => p.path === file);
      const outPath = o.out ? path(o.out) : join(folder(root), 'cache', basename(file) + '-lookroom.jpg');
      const format = z
        .enum(['jpeg', 'png', 'webp', 'avif'])
        .parse(extname(outPath).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg'));
      const lut = await lutFor(root, recipe);
      await guardOutputs(root, [file], [outPath]);
      const plan = {
        outPath,
        chips: summarizeRecipeChips(recipe, locale),
        diff: diffRecipes(p && s ? current(s, p) : createDefaultRecipe(), recipe),
      };
      if (o.plan) {
        await sharp(await readFile(file)).metadata();
        return { ...plan, plan: true };
      }
      await mkdir(dirname(outPath), { recursive: true });
      const output = await renderImageFile(file, recipe, {
        outPath,
        format,
        lut,
        ...(await focusMapsFor(root, recipe, p)),
        target: o.out ? 'original' : 'naver-blog',
        maxWidth: 1200,
        stripGps: true,
        thumbnail: { enabled: false },
      });
      const state = await mutate(
        root,
        (s) => {
          if (o.out) s.outputs = [...new Set([...(s.outputs ?? []), outPath])];
          return register(s, [makeVariant(photo(s, file), recipe)]);
        },
        who,
      );
      return { ...plan, ...output, variantId: state.activeVariantId };
    }
    case 'compare': {
      const file = input(),
        outPath = path(o.out ?? 'compare-sheet.png');
      const source = (await readState(root)).photos.find((p) => p.path === file);
      if (extname(outPath).toLowerCase() !== '.png') throw Error('Comparison output must end in .png');
      const raw = await readJson(path(required(o.recipes, '--recipes')));
      const recipes = variantsSchema.parse(raw?.variants ?? raw).map((v) => {
        if (!('recipe' in v)) return v;
        const name = v.label ?? v.name;
        return name ? { ...v.recipe, name, nameEn: name } : v.recipe;
      });
      const luts: Record<string, CubeLut> = Object.create(null);
      for (const r of recipes) {
        const lut = await lutFor(root, r);
        if (lut) luts[r.lut.src!] = lut;
      }
      await guardOutputs(root, [file], [outPath]);
      await mkdir(dirname(outPath), { recursive: true });
      const subjectMasks: Record<string, SubjectMask> = Object.create(null);
      const bound = [];
      for (const input of recipes) {
        let recipe = source ? recipeForPhoto(input, source.id) : input;
        const { maskRef } = recipe.effects.focus;
        if (source && maskRef) {
          const { subjectMask, depthMap } = await focusMapsFor(root, recipe, source);
          if (subjectMask) subjectMasks[maskRef] = subjectMask;
          if (depthMap) {
            const depthRef = 'depth-' + source.id;
            subjectMasks[depthRef] = depthMap;
            recipe = mergeRecipe(recipe, { effects: { focus: { depthRef } } });
          }
        }
        bound.push(recipe);
      }
      const result = await renderCompareSheet(file, bound, outPath, { locale, luts, subjectMasks });
      const state = await mutate(
        root,
        (s) => {
          s.outputs = [...new Set([...(s.outputs ?? []), outPath])];
          return register(
            s,
            recipes.map((r) => makeVariant(photo(s, file), r)),
          );
        },
        who,
      );
      return { ...result, variants: state.variants.slice(-recipes.length) };
    }
    case 'studio': {
      const s = await readState(root);
      if (o.context)
        return {
          ...selection(s),
          photo: s.photos.find((p) => p.id === s.activePhotoId) ?? null,
          variant: s.variants.find((v) => v.id === s.activeVariantId) ?? null,
          recentEdits: (await history(root)).slice(-5),
        };
      return launch(
        root,
        z.coerce
          .number()
          .int()
          .min(0)
          .max(65535)
          .parse(o.port ?? 4310),
        o.host ?? '127.0.0.1',
        !!o.background,
        !o['no-open'],
      );
    }
    case 'history': {
      await readState(root);
      const action = rest[0];
      if (action === 'begin') {
        const s = await mutate(root, () => [], who, 'begin');
        return { actor: who, historyCount: s.historyCount };
      }
      if (action === 'undo' || action === 'redo') {
        const s = await rewind(root, action, who);
        return { ...selection(s), variants: s.variants };
      }
      if (action || (o.since && o.since !== 'mine')) throw Error('Invalid history action');
      const entries = await history(root);
      if (!o.since) return { entries };
      const changes = entries
        .slice(entries.findLastIndex((e) => e.actor === who) + 1)
        .filter((e) => e.actor === 'user')
        .flatMap((e) =>
          e.edits.map((x) => ({
            actor: e.actor,
            timestamp: e.timestamp,
            variantId: (x.after ?? x.before)!.id,
            photoId: (x.after ?? x.before)!.photoId,
            changes: x.changes,
          })),
        );
      return { changes };
    }
    case 'export': {
      input();
      const recipe = validateRecipe(await readJson(path(required(o.recipe, '--recipe'))));
      const opts = exportSchema.parse({
        syncExposure: !!o['sync-exposure'],
        keepGps: !!o['keep-gps'],
        target: o.target,
        width: o.width ? Number(o.width) : undefined,
        thumbnail: o.thumbnail,
        quality: o.quality ? Number(o.quality) : undefined,
      });
      return batch(
        root,
        rest.map((name) => ({ path: path(name), recipe })),
        opts,
        path(o.out ?? 'export'),
        o.reference ? path(o.reference) : undefined,
      );
    }
    case 'convert': {
      const from = required(o.from, '--from'),
        to = required(o.to, '--to'),
        file = path(required(o.in, '--in'));
      const outPath = path(o.out ?? (to === 'recipe' ? 'recipe.json' : 'lookroom.' + to));
      await guardOutputs(root, [file], [outPath]);
      const content = await convert(
        root,
        from,
        to,
        await readFile(file, 'utf8'),
        basename(file),
        Number(o.size ?? 33),
      );
      await atomic(outPath, content);
      return { outPath, ...(to === 'recipe' ? { recipe: JSON.parse(content) } : {}) };
    }
    case 'mcp': {
      const { startMcpServer } = await import('@lookroom/mcp');
      await startMcpServer(cwd, execute);
      return {};
    }
    default:
      throw Error('Unknown command ' + command);
  }
}
export async function runCli(
  args = process.argv.slice(2),
  io = { stdout: (line: string) => console.log(line), stderr: (line: string) => console.error(line) },
) {
  const json = args.includes('--json');
  try {
    const result = await execute(args);
    if (args.includes('mcp') && !result.help && Object.keys(result).length === 0) return 0;
    io.stdout(
      json
        ? JSON.stringify({ ok: true, ...result })
        : String(result.help ?? result.summary ?? result.url ?? JSON.stringify(result, null, 2)),
    );
    return 0;
  } catch (e) {
    const message =
      e instanceof z.ZodError
        ? e.issues
            .slice(0, 3)
            .map((issue) => [issue.path.join('.'), issue.message].filter(Boolean).join(' — '))
            .join(', ')
        : e instanceof Error
          ? e.message
          : String(e);
    const error = message.replace(/\s+/g, ' ');
    const fix = recovery(args, error);
    if (process.send && process.connected) process.send({ error });
    if (json) io.stdout(JSON.stringify({ ok: false, error, fix }));
    else io.stderr('✗ ' + error + '\nFix: ' + fix);
    return 1;
  }
}

function recovery(args: string[], error: string) {
  const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
  const cwdIndex = args.indexOf('--cwd');
  const folder = cwdIndex >= 0 ? args[cwdIndex + 1] : args.find((a) => a.startsWith('--cwd='))?.slice(6);
  const suffix = folder ? ' --cwd ' + quote(folder) : '';
  if (/Workspace missing/.test(error)) return 'lookroom init' + suffix;
  if (/Nothing to/.test(error)) return 'lookroom history --json' + suffix;
  if (/distinct/.test(error) && args.includes('--out')) {
    const retry = args.slice();
    const replacement = args.includes('export')
      ? './export-copy'
      : args.includes('apply')
        ? './lookroom-copy.jpg'
        : args.includes('compare')
          ? './comparison-copy.png'
          : './conversion-copy';
    retry[retry.indexOf('--out') + 1] = replacement;
    return 'lookroom ' + retry.map(quote).join(' ');
  }
  if (/LUT|catalog item|EEXIST/.test(error)) return 'lookroom catalog --json' + suffix;
  if (/EADDRINUSE/.test(error)) return 'lookroom studio --port 0' + suffix;
  if (/recipe|invalid|expected|too big|too small/i.test(error)) return 'lookroom capabilities --json';
  return 'lookroom --help';
}
