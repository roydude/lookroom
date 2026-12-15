import crossSpawn from 'cross-spawn';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import { agentProviders, agentCommandResultSchema, type AgentCommandResult } from '@lookroom/core';
import type { Provider, AgentSettings, AgentStatus } from './contract.js';
import { normalizedPhoto } from './vision.js';
import { atomic, folder } from './workspace.js';

export async function agentPreview(root: string, path: string) {
  const { size, mtimeMs } = await stat(path);
  const hash = createHash('sha256')
    .update(JSON.stringify([path, size, mtimeMs]))
    .digest('hex')
    .slice(0, 24);
  const cache = join(folder(root), 'cache');
  await mkdir(cache, { recursive: true });
  if (!(await lstat(cache)).isDirectory()) throw Error('Invalid cache directory');
  const preview = join(cache, 'preview-' + hash + '.jpg');
  const saved = await lstat(preview).catch(() => undefined);
  if (saved && !saved.isFile()) throw Error('Invalid preview');
  if (!saved) await atomic(preview, await normalizedPhoto(path, 512, 'jpeg'));
  return preview;
}

const providerList = z
  .array(z.enum(agentProviders))
  .refine((list) => new Set(list).size === list.length, 'Duplicate provider');
const settingsSchema = z.strictObject({
  order: providerList.transform((order) => [...order, ...agentProviders.filter((p) => !order.includes(p))]),
  disabled: providerList.default([]),
});
const settingsFile = (root: string) => join(folder(root), 'agent-settings.json');

export async function readAgentSettings(root: string) {
  try {
    return settingsSchema.parse(JSON.parse(await readFile(settingsFile(root), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return settingsSchema.parse({ order: [] });
  }
}
export async function saveAgentSettings(root: string, input: unknown) {
  const settings = settingsSchema.parse(input);
  await atomic(settingsFile(root), JSON.stringify(settings, null, 2) + '\n');
  return settings;
}

async function executable(name: Provider, path: string) {
  // Resolve only fixed names in absolute PATH entries, never in the photo workspace.
  const base = name === 'antigravity' ? 'agy' : name;
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd'] : [''];
  for (const dir of path.split(delimiter).filter(isAbsolute)) {
    for (const ext of extensions) {
      const file = join(dir, base + ext);
      try {
        await access(file, constants.X_OK);
        if ((await stat(file)).isFile()) return file;
      } catch {
        // Missing or inaccessible PATH entry.
      }
    }
  }
}

// Read whole JSON objects from CLI event streams or fenced, multiline replies.
// Braces in quoted summaries and escaped quotes must not change nesting.
function* objects(text: string) {
  let start = -1,
    depth = 0,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '{') {
      if (depth++ === 0) start = i;
    } else if (depth && ch === '"') quoted = true;
    else if (depth && ch === '}' && --depth === 0) yield JSON.parse(text.slice(start, i + 1));
  }
  if (depth) throw Error('Incomplete agent response');
}

export function parseOutput(provider: Provider, stdout: string): unknown {
  let answer: unknown;
  for (const event of objects(stdout)) {
    if (provider === 'antigravity' && (event.status === 'ERROR' || Boolean(event.error)))
      throw Error('Agent failed');
    if (event.is_error || event.type === 'turn.failed' || event.type === 'error') throw Error('Agent failed');
    if (provider === 'codex' && event.type === 'item.completed' && event.item?.type === 'agent_message')
      answer = event.item.text;
    else if (provider === 'antigravity' && typeof event.response === 'string') answer = event.response;
    else if (provider === 'claude' && 'result' in event) answer = event.result;
    else if ('summary' in event) answer = event;
  }
  if (typeof answer === 'string') {
    const replies = [...objects(answer)];
    if (replies.length !== 1) throw Error('Expected one agent command');
    return replies[0];
  }
  if (!answer) throw Error('Missing agent response');
  return answer;
}

async function execute(
  file: string,
  provider: Provider,
  input: string,
  cwd: string,
  timeoutMs: number,
  preview?: string,
) {
  // Keep Claude's file tools disabled. Deliver the preview as an image block via stdin.
  if (preview && provider === 'claude') {
    input =
      JSON.stringify({
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: 'image/jpeg',
                data: (await readFile(preview)).toString('base64'),
              },
            },
            {
              type: 'text',
              text:
                'Attached preview: ' + JSON.stringify('.lookroom/cache/' + basename(preview)) + '\n' + input,
            },
          ],
        },
      }) + '\n';
  }
  // agy requires the request on argv. Only stage the stripped preview in this
  // invocation's private directory and keep the sandbox enabled in both modes.
  if (provider === 'antigravity' && preview) {
    await copyFile(preview, join(cwd, 'preview.jpg'), constants.COPYFILE_EXCL);
    input =
      'Read ./preview.jpg in the current directory to inspect the photo visually before answering.\n' + input;
  }
  const args =
    provider === 'antigravity'
      ? [
          '--print=' + (file.endsWith('.cmd') ? input.replace(/[\r\n]+/g, ' ') : input),
          '--output-format',
          'json',
          '--effort',
          'medium',
          '--disable-slash-commands',
          '--sandbox',
          '--print-timeout',
          Math.ceil(timeoutMs / 1000) + 's',
          ...(preview ? ['--dangerously-skip-permissions'] : []),
        ]
      : provider === 'codex'
        ? [
            'exec',
            ...(preview ? ['-i', preview] : []),
            '--json',
            '--skip-git-repo-check',
            '--ephemeral',
            '--ignore-user-config',
            '--sandbox',
            'read-only',
            '--disable',
            'shell_tool',
            '--disable',
            'apps',
            '--disable',
            'hooks',
            '--disable',
            'multi_agent',
            '-c',
            'web_search="disabled"',
            '-c',
            'model_reasoning_effort="medium"',
            '-c',
            'approval_policy="never"',
            '-',
          ]
        : [
            '-p',
            ...(preview
              ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
              : ['--output-format', 'json']),
            '--tools',
            '',
            '--strict-mcp-config',
            '--safe-mode',
            '--disable-slash-commands',
            '--no-session-persistence',
            '--permission-mode',
            'dontAsk',
          ];
  return new Promise<string>((resolve, reject) => {
    // Kill the whole CLI process group on timeout,
    // including any native executable launched by an npm wrapper.
    const detached = process.platform !== 'win32';
    const child = crossSpawn.spawn(file, args, {
      cwd,
      detached,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = () => {
      clearTimeout(timer);
      if (child.pid && (detached || child.exitCode === null)) {
        try {
          if (detached) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {
          // The child may have exited while the timer fired.
        }
      }
      reject(Error('Agent stopped'));
    };
    const timer = setTimeout(stop, timeoutMs);
    child.stdout.on('data', (data: Buffer) => {
      size += data.length;
      if (size > 512 * 1024) stop();
      else chunks.push(data);
    });
    child.on('error', stop);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(Error('Agent failed'));
      else resolve(Buffer.concat(chunks).toString());
    });
    child.stdin.on('error', stop);
    child.stdin.end(provider === 'antigravity' ? undefined : input);
  });
}

export function createAgentBridge(path = process.env.PATH ?? '', timeoutMs = 45_000) {
  let cache: Promise<Map<Provider, string>> | undefined;
  async function detect() {
    const files = new Map<Provider, string>();
    for (const name of agentProviders) {
      const file = await executable(name, path);
      if (file) files.set(name, file);
    }
    return files;
  }
  const installed = () => (cache ??= detect());
  async function status(settings: Partial<AgentSettings> = {}): Promise<AgentStatus> {
    const { order, disabled } = settingsSchema.parse({ order: [], ...settings });
    const files = await installed();
    const providers = order.filter((name) => files.has(name) && !disabled.includes(name));
    return {
      available: providers.length > 0,
      providers,
      installed: [...files.keys()],
      order,
      disabled,
      active: providers[0] ?? 'smart',
    };
  }
  return {
    status,
    async invoke(
      provider: Provider | 'auto',
      input: string,
      preview?: string,
      validate: (value: unknown) => AgentCommandResult = (value) => agentCommandResultSchema.parse(value),
      settings?: Partial<AgentSettings>,
    ) {
      const files = await installed();
      let failure: unknown = Error('Agent not installed');
      for (const active of (await status(settings)).providers) {
        const file = files.get(active)!;
        if (provider !== 'auto' && active !== provider) continue;
        const cwd = await mkdtemp(join(tmpdir(), 'lookroom-agent-'));
        try {
          const output = await execute(file, active, input, cwd, timeoutMs, preview);
          return { engine: active, result: validate(parseOutput(active, output)) };
        } catch (error) {
          failure = error;
        } finally {
          await rm(cwd, { recursive: true, force: true });
        }
      }
      throw failure;
    },
  };
}
