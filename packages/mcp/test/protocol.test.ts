import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { it, expect } from 'vitest';
import { mkdtemp, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
it.each(['mcp', 'cli'])(
  'runs tools over %s stdio',
  async (name) => {
    const cwd = await mkdtemp(join(tmpdir(), 'lookroom-mcp-'));
    const client = new Client({ name: 'test', version: '1' });
    try {
      const image = 'input.png';
      await writeFile(
        join(cwd, image),
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      );
      const bin = fileURLToPath(new URL('../../' + name + '/dist/bin.js', import.meta.url));
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [bin, ...(name === 'cli' ? ['mcp'] : []), '--cwd', cwd],
        }),
      );
      expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
        'analyze_photo',
        'apply_recipe',
        'export_photos',
        'generate_variants',
        'get_studio_changes',
        'open_studio',
        'render_compare_sheet',
        'search_presets',
      ]);
      async function tool(name: string, args: Record<string, unknown>) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.content).slice(0, 200)).not.toBe(true);
        return result;
      }
      expect((await tool('analyze_photo', { image })).structuredContent).toHaveProperty('photos');
      expect((await tool('search_presets', { query: 'cafe' })).structuredContent).toHaveProperty('items');
      const { variants, matchedReferences } = (
        await tool('generate_variants', { image, query: 'coastal landscape' })
      ).structuredContent as {
        variants: unknown[];
        matchedReferences: { id: string }[];
      };
      expect(matchedReferences[0].id).toBe('coastal-editorial-landscape');
      expect(variants[0]).toMatchObject({
        id: 'travel-jeju-ocean',
        light: { contrast: 16, whites: 12, blacks: -12 },
        color: { saturation: 0, vibrance: 18 },
        detail: { dehaze: 8, sharpening: 18 },
      });
      const sheet = await tool('render_compare_sheet', { image, variants });
      expect(sheet.content).toContainEqual(
        expect.objectContaining({
          type: 'image',
          mimeType: 'image/png',
          data: expect.stringMatching(/^iVBOR/),
        }),
      );
      const recipe = variants[0];
      await tool('apply_recipe', { image, recipe });
      await tool('get_studio_changes', {});
      const { manifest } = (await tool('export_photos', { images: [image], recipe })).structuredContent as {
        manifest: { outPath: string }[];
      };
      expect((await stat(manifest[0].outPath)).size).toBeGreaterThan(0);
    } finally {
      await client.close();
      await rm(cwd, { recursive: true, force: true });
    }
  },
  20000,
);
