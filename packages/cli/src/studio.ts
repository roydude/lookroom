import { createServer, type IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile, realpath } from 'node:fs/promises';
import { existsSync, watch } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import sharp from 'sharp';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  createDefaultRecipe,
  parseAgentCommand,
  agentInstructions,
  commandRequestSchema,
  localCommand,
  mergeRecipe,
  recipeSchema,
  shortcutUpdateSchema,
  smartCommand,
  updateDictionary,
  validateRecipe,
  type AgentCommandResult,
  type RecipePatch,
  type Recipe,
  type ShortcutDictionary,
} from '@lookroom/core';
import { decodeImageFile } from '@lookroom/engine';
import { matchReferences } from '@lookroom/registry';
import { critiqueGrade, critiquePreview } from './critique.js';
import { hasNativeAppleVision } from './vision.js';
import { agentPreview, createAgentBridge, readAgentSettings, saveAgentSettings } from './agent.js';
import { focusMapsFor, maskByteLimit, nativeMaskFor, readMaskPng, writeMaskPng } from './masks.js';
import {
  commandHistory,
  commandResponse,
  planCommand,
  recipeForPhoto,
  resolveFocusTarget,
} from './contract.js';
import { analyze, batch, convert, cubeText, exportSchema, items, lutFor, synced } from './media.js';
import {
  applyEdits,
  appliedHistory,
  changeShortcuts,
  deleteVariant,
  deleteVariants,
  removePhoto,
  current,
  edit,
  folder,
  makeVariant,
  mutate,
  readState,
  readShortcuts,
  register,
  rewind,
  select,
  selected,
  selection,
  variant,
  discover,
} from './workspace.js';
import type { ClientMessage, ServerMessage, StudioState } from './contract.js';
function reviewedPatch(patch: RecipePatch, checked: Recipe): RecipePatch {
  function pick(shape: unknown, value: unknown): unknown {
    if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return value;
    return Object.fromEntries(
      Object.entries(shape).map(([key, field]) => [
        key,
        pick(field, (value as Record<string, unknown>)[key]),
      ]),
    );
  }
  return pick(patch, checked) as RecipePatch;
}

const coordinate = z.number().min(0).max(1);
const subjectOptionsSchema = z.strictObject({
  center: z.tuple([coordinate, coordinate]).optional(),
  kind: z.enum(['auto', 'person', 'subject']).optional(),
});
async function focusCapabilities() {
  return { nativeSubject: await hasNativeAppleVision(), platform: process.platform };
}
const selectionSchema = z
  .strictObject({
    activePhotoId: z.string(),
    activeVariantId: z.string().nullable(),
    compareMode: z.enum(['split', 'grid', 'before', 'after']),
    compareTarget: z.string(),
    split: z.number().min(0).max(1),
  })
  .partial();
const patch = z.record(z.string(), z.unknown()).transform((x) => x as RecipePatch);
const updateSchema = z.object({ recipe: patch, name: z.string().min(1).optional() });
const addSchema = updateSchema
  .partial()
  .extend({ photoId: z.string().optional(), duplicateOf: z.string().optional() });
export function studioBundle() {
  return ['../../studio/dist/', '../studio/', './studio/']
    .map((path) => fileURLToPath(new URL(path, import.meta.url)))
    .find((path) => existsSync(join(path, 'index.html')));
}
async function hydrate(root: string) {
  const s = await readState(root);
  // Refresh legacy analyses once so existing workspaces get the contrast hints too.
  const missing = s.photos.filter((p) => p.analysis?.flatContrast === undefined && !p.error);
  if (!missing.length) return s;
  for (const p of missing) {
    try {
      p.analysis = await analyze(p.path);
    } catch (e) {
      p.error = String(e);
    }
  }
  return mutate(root, (next) => {
    for (const p of missing) {
      const dest = selected(next, p.id);
      if (dest.analysis?.flatContrast === undefined) {
        dest.analysis = p.analysis;
        dest.error = p.error;
      }
    }
  });
}
async function bytes(req: IncomingMessage, limit = 16 * 1024 * 1024) {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error('Request too large');
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}
async function body(req: IncomingMessage) {
  return JSON.parse((await bytes(req)).toString() || '{}');
}
async function preview(path: string, size?: number) {
  const { data, width, height } = await decodeImageFile(path);
  const image = sharp(data, { raw: { width, height, channels: 4 } });
  if (size) image.resize(size, size, { fit: 'inside', withoutEnlargement: true });
  return image.withIccProfile('srgb').png().toBuffer();
}
export interface StudioOptions {
  cwd?: string;
  root?: string;
  port?: number;
  host?: string;
  dist?: string;
  /** Override CLI lookup directories. An empty PATH keeps Studio offline. */
  agentPath?: string;
  agentTimeoutMs?: number;
}
export async function createStudioServer(options: StudioOptions = {}) {
  const root = discover(options.root ?? options.cwd ?? process.cwd()),
    host = options.host ?? '127.0.0.1',
    dist = options.dist ?? studioBundle();
  let last = await readState(root);
  const bridge = createAgentBridge(options.agentPath, options.agentTimeoutMs);
  async function runCommand(data: unknown) {
    const request = commandRequestSchema.parse(data);
    const [before, catalog, dictionary] = await Promise.all([
      hydrate(root),
      items(root),
      readShortcuts(root),
    ]);
    if (
      (request.photoId !== undefined && request.photoId !== before.activePhotoId) ||
      (request.activeVariantId !== undefined && request.activeVariantId !== before.activeVariantId)
    )
      throw Error('Selection changed');
    const photo = before.photos.find((p) => p.id === before.activePhotoId);
    const recipe = photo && current(before, photo);
    const analysis = photo?.analysis;
    const matchedReferences = matchReferences(request.prompt, analysis, 2);
    async function prepare(engine: string, result: AgentCommandResult, previewPath?: string) {
      const target = result.focusTarget;
      const focus = result.recipePatch?.effects?.focus;
      // A strength or inversion edit must retain the exact previously selected matte.
      const retarget =
        target || focus?.center || focus?.maskRef !== undefined || recipe?.effects.focus.mode !== 'subject';
      if (photo && retarget && (target?.mode ?? focus?.mode) === 'subject') {
        const center = target ? target.center : (focus?.center ?? recipe?.effects.focus.center);
        const kind = target?.kind ?? (/인물|portrait/i.test(request.prompt) ? 'person' : 'auto');
        // An unavailable helper or a photo with no separable foreground can still
        // use the on-demand depth pack. Only commit a native key after writing its PNG.
        const native = (await hasNativeAppleVision())
          ? await nativeMaskFor(root, photo, { center, kind }).catch(() => undefined)
          : undefined;
        if (target) result = resolveFocusTarget(result, photo.id, native?.maskRef);
        else if (focus) focus.maskRef = native?.maskRef ?? 'depth-' + photo.id;
      } else if (target) {
        if (!photo) throw Error('No photo selected');
        result = resolveFocusTarget(result, photo.id);
      }
      const resolved = result.recipePatch?.effects?.focus;
      if (photo && resolved?.maskRef?.startsWith('vision-')) {
        const ref = 'depth-' + photo.id;
        resolved.depthRef = (await readMaskPng(root, ref)) ? ref : null;
      }
      if (
        photo &&
        recipe &&
        engine !== 'local' &&
        (result.recipePatch || result.createVariants || result.applyPreset)
      ) {
        const preview = await critiquePreview(previewPath ?? (await agentPreview(root, photo.path)));
        const photoId = photo.id;
        async function review(input: Recipe, base = createDefaultRecipe()) {
          const candidate = recipeForPhoto(input, photoId);
          const maps = await focusMapsFor(root, candidate, photo);
          if (maps.depthMap) candidate.effects.focus.depthRef = 'depth-' + photoId;
          const lut = await lutFor(root, candidate);
          return critiqueGrade(
            preview,
            candidate,
            request.prompt,
            matchedReferences[0].guardrails,
            { ...maps, lut },
            base,
          ).recipe;
        }
        if (result.createVariants) {
          const checked = [];
          for (const look of result.createVariants) checked.push(await review(look));
          result.createVariants = checked;
        } else {
          const preset = catalog.find((p) => p.kind === 'preset' && p.id === result.applyPreset);
          const base = preset?.kind === 'preset' ? preset.recipe : recipe;
          const patch = result.recipePatch ?? {};
          const checked = await review(mergeRecipe(base, patch), base);
          // Keep learned shortcuts sparse. Unrelated user settings must never
          // be copied from this photo when replaying an accepted command.
          if (result.recipePatch) result.recipePatch = reviewedPatch(patch, checked);
        }
      }
      const plan = planCommand(
        before,
        result,
        catalog,
        randomUUID,
        (r, ref, target) => synced(r, ref, target).recipe,
      );
      return { engine, result: plan.result, plan };
    }
    async function resolveCommand() {
      const local = localCommand(request, catalog, dictionary, recipe);
      if (local) return prepare('local', local);
      const provider = request.provider ?? 'auto';
      const settings = provider === 'smart' ? undefined : await readAgentSettings(root);
      if (provider !== 'smart' && (await bridge.status(settings)).available) {
        try {
          // Only the downsized, metadata-stripped preview goes to the connected CLI.
          const [image, capabilities] = await Promise.all([
            photo ? agentPreview(root, photo.path) : undefined,
            focusCapabilities(),
          ]);
          const context = {
            focusCapabilities: capabilities,
            matchedReferences,
            prompt: request.prompt,
            locale: request.locale,
            analysis: analysis && {
              sceneHint: analysis.sceneHint,
              meanLuminance: analysis.meanLuminance,
              luminanceStdDev: analysis.luminanceStdDev,
              flatContrast: analysis.flatContrast,
              possibleHaze: analysis.possibleHaze,
              colorCast: analysis.colorCast,
              clipping: analysis.clipping,
              tonalDistribution: analysis.tonalDistribution,
              saturation: analysis.saturation,
            },
            recipe,
            selection: selection(before),
            catalog: catalog.map(({ kind, id }) => ({ kind, id })),
          };
          const remote = await bridge.invoke(
            provider,
            agentInstructions + '\n' + JSON.stringify(context),
            image,
            (value) => {
              const result = parseAgentCommand(value, request.prompt);
              const sources = [
                result.recipePatch?.lut?.src,
                ...(result.createVariants ?? []).map((r) => r.lut.src),
              ];
              if (
                sources.some((src) => src && !catalog.some((item) => item.kind === 'lut' && item.src === src))
              )
                throw Error('Unknown LUT');
              if (
                result.applyPreset &&
                !catalog.some((item) => item.kind === 'preset' && item.id === result.applyPreset)
              )
                throw Error('Unknown preset');
              return result;
            },
            settings,
          );
          return await prepare(remote.engine, remote.result, image);
        } catch {
          // A malformed or unavailable CLI must never commit a partial edit.
        }
      }
      return prepare(
        provider === 'smart' ? 'smart' : 'smart-fallback',
        smartCommand(request, catalog, analysis, recipe),
      );
    }
    // Resolve outside the workspace lock. A slow CLI must not block ordinary edits.
    const { engine, result, plan } = await resolveCommand();
    const id = randomUUID();
    const meta = commandHistory(engine, result, plan.changed, id);
    let response: ReturnType<typeof commandResponse>;
    const respond = (state: StudioState) => (latest: ShortcutDictionary) => {
      response = commandResponse(state, result, request, engine, plan.changed, latest, id, meta.uiCommandId);
      return response.dictionary;
    };
    if (plan.changed || meta.uiCommandId) {
      await mutate(
        root,
        (s) => {
          if (s.revision !== before.revision) throw Error('Workspace changed');
          Object.assign(s, plan.state);
          return {
            ...meta,
            edits: plan.edits,
            usageId: engine === 'local' ? undefined : id,
            shortcuts: respond(s),
          };
        },
        meta.actor,
      );
    } else {
      const state = plan.history
        ? await rewind(root, plan.history, meta.actor, before.revision)
        : await readState(root);
      if (!plan.history && state.revision !== before.revision) throw Error('Workspace changed');
      await changeShortcuts(root, respond(state));
    }
    return response!;
  }
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  function send(client: WebSocket, message: ServerMessage) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  }
  function notify(s: StudioState) {
    if (s.revision <= last.revision) return;
    const addedVariants = s.variants.filter((v) => !last.variants.some((x) => x.id === v.id));
    last = s;
    const summary = addedVariants.length
      ? '새 보정안 ' + addedVariants.length + '개를 추가했어요'
      : '작업 내용을 업데이트했어요';
    for (const client of ws.clients)
      send(client, { type: 'workspace_updated', summary, addedVariants, revision: s.revision });
  }
  async function dispatch(message: ClientMessage) {
    const s = await mutate(
      root,
      (s) => {
        if (message.type === 'selection') return select(s, selectionSchema.parse(message.selection));
        if (message.type !== 'update_variant') throw Error('Unknown message');
        const { recipe, name } = updateSchema.parse(message);
        const v = variant(s, z.string().parse(message.id));
        const changes = [
          edit(v, {
            ...v,
            name: name ?? v.name,
            recipe: recipeForPhoto(mergeRecipe(v.recipe, recipe), v.photoId),
          }),
        ];
        applyEdits(s, changes);
        select(s, { activePhotoId: v.photoId, activeVariantId: v.id });
        return changes;
      },
      'user',
    );
    notify(s);
    return s;
  }
  ws.on('connection', (client) => {
    client.on('error', () => client.terminate());
    let queue = Promise.resolve();
    client.on('message', (raw) => {
      queue = queue
        .then(() => dispatch(JSON.parse(raw.toString())))
        .then(() => {})
        .catch((e) => send(client, { type: 'error', error: e.message }));
    });
  });
  async function post(route: string, data: unknown) {
    if (route === 'export') {
      const o = exportSchema.parse(data);
      const s = await readState(root);
      const photos = o.photoIds
        ? o.photoIds.map((id) => selected(s, id))
        : o.all === false
          ? [selected(s)]
          : s.photos;
      return batch(
        root,
        photos.map((p) => ({ ...p, recipe: o.recipe ?? current(s, p) })),
        o,
        join(root, 'export'),
        o.referenceId ? selected(s, o.referenceId).path : undefined,
      );
    }
    if (route === 'convert/xmp' || route === 'convert/cube') {
      const type = route.slice(8);
      const input = z
        .union([
          z.strictObject({ content: z.string(), name: z.string().optional() }),
          z.strictObject({ recipe: recipeSchema, size: z.union([z.literal(17), z.literal(33)]).optional() }),
        ])
        .parse(data);
      if ('content' in input)
        return {
          recipe: validateRecipe(
            JSON.parse(await convert(root, type, 'recipe', input.content, input.name ?? 'imported')),
          ),
        };
      return { content: await convert(root, 'recipe', type, JSON.stringify(input.recipe), '', input.size) };
    }
    if (route === 'history/undo' || route === 'history/redo') {
      const { uiCommandId } = z.object({ uiCommandId: z.string().min(1).optional() }).parse(data);
      return rewind(root, route === 'history/undo' ? 'undo' : 'redo', 'user', undefined, uiCommandId);
    }
    if (route === 'variants/delete') {
      const { ids } = z.strictObject({ ids: z.array(z.string().min(1)).min(1) }).parse(data);
      return mutate(root, (s) => deleteVariants(s, ids), 'user');
    }
    if (route === 'variants') {
      const o = addSchema.parse(data);
      return mutate(
        root,
        (s) => {
          const source = o.duplicateOf ? variant(s, o.duplicateOf) : undefined;
          const p = selected(s, o.photoId ?? source?.photoId ?? s.activePhotoId);
          const recipe = mergeRecipe(source?.recipe ?? current(s, p), o.recipe ?? {});
          return register(s, [
            makeVariant(p, recipe, o.name ?? (source ? source.name + ' copy' : recipe.name)),
          ]);
        },
        'user',
      );
    }
    if (route === 'sync-tone') {
      const o = z.strictObject({ syncExposure: z.boolean().optional() }).parse(data);
      if (o.syncExposure) await hydrate(root);
      return mutate(
        root,
        (s) => {
          const ref = selected(s),
            base = current(s, ref);
          const variants = s.photos
            .filter((p) => p !== ref)
            .map((p) => {
              if (o.syncExposure && (!ref.analysis || !p.analysis)) throw Error('Could not analyze photo');
              return makeVariant(p, o.syncExposure ? synced(base, ref.analysis!, p.analysis!).recipe : base);
            });
          if (!variants.length) throw Error('No other photos');
          const edits = variants.map((v) => edit(null, v));
          applyEdits(s, edits);
          return edits;
        },
        'user',
      );
    }
    throw Error('Unknown API route');
  }
  let port = options.port ?? 4310;
  const allowed = (req: IncomingMessage) => {
    const authority = req.headers.host;
    if (
      !authority ||
      !['localhost', '127.0.0.1', '[::1]', host.includes(':') ? '[' + host + ']' : host].some(
        (h) => authority === h + ':' + port,
      )
    )
      return false;
    return !req.headers.origin || req.headers.origin === 'http://' + authority;
  };
  const http = createServer(async (req, res) => {
    const sendBody = (type: string, data: string | Buffer, code = 200) => {
      res.writeHead(code, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    };
    const json = (value: unknown, code = 200) =>
      sendBody('application/json; charset=utf-8', JSON.stringify(value), code);
    try {
      if (!allowed(req)) return json({ error: 'Forbidden origin' }, 403);
      const url = new URL(req.url!, 'http://localhost'),
        path = url.pathname,
        method = req.method;
      if (method === 'GET' && path === '/api/focus/capabilities') return json(await focusCapabilities());
      const extraction = path.match(/^\/api\/masks\/([a-zA-Z0-9_-]+)\/extract$/);
      if (extraction && method === 'POST') {
        const photo = (await readState(root)).photos.find((p) => p.id === extraction[1]);
        if (!photo) return json({ error: 'Unknown photo' }, 404);
        const opts = subjectOptionsSchema.parse(await body(req));
        if (!(await hasNativeAppleVision())) return json({ error: 'Apple Vision unavailable' }, 503);
        return json(await nativeMaskFor(root, photo, opts));
      }
      const mask = path.match(/^\/api\/masks\/([a-zA-Z0-9_-]{1,200})$/);
      if (mask && (method === 'GET' || method === 'PUT')) {
        if (method === 'GET') {
          const png = await readMaskPng(root, mask[1]);
          return png ? sendBody('image/png', png) : json({ error: 'Mask not found' }, 404);
        }
        if (Number(req.headers['content-length']) > maskByteLimit)
          return json({ error: 'Mask too large' }, 413);
        await writeMaskPng(root, mask[1], await bytes(req, maskByteLimit));
        return json({ ok: true });
      }
      const match = path.match(/^\/api\/photos\/([^/]+)\/(original|thumbnail)$/);
      if (method === 'GET') {
        if (path === '/api/history') return json({ items: await appliedHistory(root) });
        if (path === '/api/state') return json(await hydrate(root));
        if (path === '/api/agent/status') return json(await bridge.status(await readAgentSettings(root)));
        if (path === '/api/shortcuts') return json(await readShortcuts(root));
        if (path === '/api/catalog') return json({ items: await items(root) });
        if (match) {
          const p = selected(await readState(root), match[1]);
          return sendBody(
            'image/png',
            await preview(
              p.path,
              match[2] === 'thumbnail' ? 240 : url.searchParams.get('proxy') === '1' ? 1600 : undefined,
            ),
          );
        }
        if (path.startsWith('/api/luts/'))
          return sendBody('text/plain', await cubeText(root, decodeURIComponent(path.slice(10))));
        if (!path.startsWith('/api/')) {
          if (!dist) {
            if (req.headers.accept?.includes('application/json'))
              return json({ studio: false, state: '/api/state' });
            return sendBody(
              'text/html; charset=utf-8',
              '<!doctype html><title>Lookroom</title><h1>Lookroom Studio</h1><p>Studio UI has not been built.</p><a href="/api/state">Workspace JSON</a>',
            );
          }
          const base = await realpath(dist);
          const file = await realpath(
            resolve(base, path === '/' ? 'index.html' : decodeURIComponent(path.slice(1))),
          );
          if (!file.startsWith(base + sep)) return json({ error: 'Forbidden' }, 403);
          const mime: Record<string, string> = {
            '.html': 'text/html',
            '.js': 'text/javascript',
            '.css': 'text/css',
            '.svg': 'image/svg+xml',
            '.png': 'image/png',
            '.woff2': 'font/woff2',
            '.wasm': 'application/wasm',
            '.json': 'application/json',
          };
          return sendBody(mime[extname(file)] ?? 'application/octet-stream', await readFile(file));
        }
      }
      if (method === 'PUT' && path === '/api/agent/settings')
        return json(await bridge.status(await saveAgentSettings(root, await body(req))));
      if (method === 'POST' && (path === '/api/agent/command' || path === '/api/command')) {
        const result = await runCommand(await body(req));
        notify(result.state);
        return json(result);
      }
      if ((method === 'POST' || method === 'DELETE') && path === '/api/shortcuts') {
        const input = await body(req);
        const update = shortcutUpdateSchema.parse(
          method === 'DELETE' ? { action: 'delete', id: input.id } : input,
        );
        return json(await changeShortcuts(root, (dict) => updateDictionary(dict, update, randomUUID())));
      }
      if (method === 'PUT' && path === '/api/state/selection')
        return json(await dispatch({ type: 'selection', selection: await body(req) }));
      const removal = path.match(/^\/api\/photos\/([^/]+)$/);
      if (method === 'DELETE' && removal) {
        const state = await mutate(root, (s) => removePhoto(s, decodeURIComponent(removal[1])), 'user');
        notify(state);
        return json(state);
      }
      const deletion = path.match(/^\/api\/variants\/([^/]+)$/);
      if (method === 'DELETE' && deletion) {
        const state = await mutate(root, (s) => deleteVariant(s, decodeURIComponent(deletion[1])), 'user');
        notify(state);
        return json(state);
      }
      if (method === 'PUT' && path.startsWith('/api/variants/')) {
        const data = await body(req);
        return json(
          await dispatch({
            ...('recipe' in data ? data : { recipe: data }),
            type: 'update_variant',
            id: path.slice(14),
          }),
        );
      }
      if (method === 'POST' && path.startsWith('/api/')) {
        const result = await post(path.slice(5), await body(req));
        if ('revision' in result) notify(result);
        return json(result);
      }
      json({ error: 'Not found' }, 404);
    } catch (e) {
      json({ error: e instanceof Error ? e.message : String(e) }, 400);
    }
  });
  http.on('upgrade', (req, socket, head) => {
    if (!allowed(req) || req.url !== '/ws') return socket.destroy();
    ws.handleUpgrade(req, socket, head, (client) => ws.emit('connection', client, req));
  });
  await new Promise<void>((done, reject) => {
    http.once('error', reject);
    http.listen(port, host, () => {
      http.off('error', reject);
      done();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string') throw Error('No bound address');
  port = address.port;
  const watcher = watch(folder(root), (_, name) => {
    if (!name || name === 'state.json')
      readState(root)
        .then(notify)
        .catch((e) => {
          for (const client of ws.clients) send(client, { type: 'error', error: String(e) });
        });
  });
  return {
    server: http,
    ws,
    port,
    url: 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + port,
    studioAvailable: !!dist,
    close: async () => {
      watcher.close();
      for (const client of ws.clients) client.terminate();
      ws.close();
      await new Promise<void>((done) => {
        http.close(() => done());
        http.closeAllConnections();
      });
    },
  };
}
