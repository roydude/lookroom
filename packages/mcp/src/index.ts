import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { z } from 'zod';
import { mergeRecipe, type Analysis } from '@lookroom/core';
import { presets, type PhotographicReference } from '@lookroom/registry';
type Execute = (args: string[], cwd: string) => Promise<Record<string, unknown>>;
const peer = '@lookroom/cli';
const run: Execute = async (args, cwd) => (await import(peer)).execute(args, cwd);
const image = z.string().min(1),
  locale = z.enum(['ko', 'en']).optional(),
  who = z.string().min(1).default('agent');
const recipe = z
  .union([z.string().min(1), z.record(z.string(), z.unknown())])
  .describe('Path or complete Lookroom recipe JSON');
const tools = {
  analyze_photo: z.object({ image, locale, query: z.string().optional() }),
  search_presets: z.object({
    query: z.string().optional(),
    category: z.string().optional(),
    kind: z.enum(['lut', 'preset']).optional(),
  }),
  generate_variants: z.object({
    image,
    query: z.string().optional(),
    presetIds: z.array(z.string()).min(3).max(6).optional(),
  }),
  render_compare_sheet: z.object({
    image,
    variants: z.union([z.string(), z.array(z.record(z.string(), z.unknown())).min(3).max(6)]),
    out: z.string().optional(),
    locale,
    who,
  }),
  apply_recipe: z.object({ image, recipe, out: z.string().optional(), plan: z.boolean().optional(), who }),
  open_studio: z.object({
    port: z.number().int().min(0).max(65535).optional(),
    noOpen: z.boolean().optional(),
  }),
  get_studio_changes: z.object({ who }),
  export_photos: z.object({
    images: z.array(image).min(1),
    recipe,
    out: z.string().optional(),
    reference: z.string().optional(),
    syncExposure: z.boolean().optional(),
    target: z.enum(['naver-blog', 'instagram', 'original']).optional(),
    width: z.union([z.literal(966), z.literal(1200)]).optional(),
    thumbnail: z.enum(['none', '1:1', '3:2']).optional(),
    quality: z.number().int().min(1).max(100).optional(),
  }),
};
const descriptions: Record<keyof typeof tools, string> = {
  analyze_photo:
    'Analyze luminance, clipping, color and EXIF. Returns starter adjustments, matched photographic references and preset IDs. Supply query for a scene or mood.',
  search_presets: 'Search built-in and local recipes and LUTs in Korean or English.',
  generate_variants:
    'Adapt 3–6 built-in presets to a photo. Pass the returned variants to render_compare_sheet.',
  render_compare_sheet:
    'Register 3–6 variants and return a labeled PNG for visual review. Accepts an array or JSON path.',
  apply_recipe: 'Validate and render a non-destructive edit. Set plan to preview changes without writing.',
  open_studio: 'Start a local background Studio and return its URL and PID.',
  get_studio_changes: 'Read selection and user edits since this actor last worked.',
  export_photos: 'Export a batch to sRGB JPEG with GPS removed, optionally syncing exposure.',
};
export function createMcpServer(cwd = process.cwd(), execute: Execute = run) {
  const server = new McpServer({ name: 'lookroom', version: '0.1.0' });
  const cli = (...args: string[]) => execute(args, cwd);
  const path = (p: string) => resolve(cwd, p);
  const flag = (key: string, x: unknown) =>
    x === undefined || x === false ? [] : x === true ? ['--' + key] : ['--' + key + '=' + String(x)];
  for (const name of Object.keys(tools) as (keyof typeof tools)[]) {
    const schema: z.ZodObject = tools[name];
    server.registerTool(name, { description: descriptions[name], inputSchema: schema }, async (input) => {
      let temp: string | undefined;
      async function file(value: unknown) {
        if (typeof value === 'string') return path(value);
        temp = await mkdtemp(join(tmpdir(), 'lookroom-'));
        const filename = join(temp, 'data.json');
        await writeFile(filename, JSON.stringify(value));
        return filename;
      }
      try {
        const request = async (): Promise<Record<string, unknown>> => {
          switch (name) {
            case 'analyze_photo': {
              const a = tools[name].parse(input);
              return cli('analyze', path(a.image), ...flag('locale', a.locale), ...flag('query', a.query));
            }
            case 'search_presets': {
              const a = tools[name].parse(input);
              return cli(
                'catalog',
                ...flag('query', a.query),
                ...flag('category', a.category),
                ...flag('kind', a.kind),
              );
            }
            case 'generate_variants': {
              const a = tools[name].parse(input);
              const result = await cli('analyze', path(a.image), ...flag('query', a.query));
              const [photo] = result.photos as (Analysis & {
                recommendedPresets: string[];
                matchedReferences: PhotographicReference[];
              })[];
              const ids =
                a.presetIds ??
                [...new Set([...photo.recommendedPresets, ...presets.map((p) => p.id)])].slice(0, 4);
              return {
                matchedReferences: photo.matchedReferences,
                variants: ids.map((id) => {
                  const p = presets.find((p) => p.id === id);
                  if (!p) throw Error('Unknown preset ' + id);
                  const reference = photo.matchedReferences.find((ref) => ref.presetId === id);
                  const starter = mergeRecipe(p.recipe, photo.starterDelta);
                  return reference ? mergeRecipe(starter, reference.referenceRecipe) : starter;
                }),
              };
            }
            case 'get_studio_changes': {
              const a = tools[name].parse(input);
              return {
                ...(await cli('history', '--since', 'mine', ...flag('who', a.who))),
                context: await cli('studio', '--context'),
              };
            }
            case 'open_studio': {
              const a = tools[name].parse(input);
              await cli('init');
              return cli('studio', '--background', ...flag('port', a.port), ...flag('no-open', a.noOpen));
            }
            case 'render_compare_sheet': {
              const a = tools[name].parse(input);
              await cli('init');
              return cli(
                'compare',
                path(a.image),
                '--recipes',
                await file(a.variants),
                ...flag('out', a.out),
                ...flag('locale', a.locale),
                ...flag('who', a.who),
              );
            }
            case 'apply_recipe': {
              const a = tools[name].parse(input);
              if (!a.plan) await cli('init');
              return cli(
                'apply',
                path(a.image),
                '--recipe',
                await file(a.recipe),
                ...flag('out', a.out),
                ...flag('plan', a.plan),
                ...flag('who', a.who),
              );
            }
            case 'export_photos': {
              const a = tools[name].parse(input);
              return cli(
                'export',
                ...a.images.map(path),
                '--recipe',
                await file(a.recipe),
                ...flag('target', a.target),
                ...flag('reference', a.reference),
                ...flag('sync-exposure', a.syncExposure),
                ...flag('width', a.width),
                ...flag('quality', a.quality),
                ...flag('thumbnail', a.thumbnail),
                ...flag('out', a.out),
              );
            }
          }
        };
        const result = await request();
        const text = { type: 'text' as const, text: JSON.stringify(result) };
        if (name === 'render_compare_sheet') {
          const data = (await readFile(String(result.outPath))).toString('base64');
          return {
            content: [text, { type: 'image' as const, mimeType: 'image/png', data }],
            structuredContent: result,
          };
        }
        return { content: [text], structuredContent: result };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }],
        };
      } finally {
        if (temp) await rm(temp, { recursive: true, force: true });
      }
    });
  }
  return server;
}
export async function startMcpServer(cwd = process.cwd(), execute: Execute = run) {
  const server = createMcpServer(cwd, execute);
  await server.connect(new StdioServerTransport());
  return server;
}
