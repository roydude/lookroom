import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

const names = ['codex', 'claude'] as const;
type Provider = (typeof names)[number];

async function executable(name: Provider, path: string) {
  // Never resolve a CLI relative to the photo workspace, or through a shell.
  for (const dir of path.split(delimiter).filter(isAbsolute)) {
    const file = join(dir, process.platform === 'win32' ? name + '.exe' : name);
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch {
      // Missing or inaccessible PATH entry.
    }
  }
}

function parseOutput(provider: Provider, stdout: string): unknown {
  // Codex emits JSONL events, Claude wraps the final answer in a result object.
  if (provider === 'claude') {
    const response = JSON.parse(stdout);
    if (response.is_error) throw Error('Agent failed');
    return typeof response.result === 'string' ? JSON.parse(response.result) : (response.result ?? response);
  }
  let answer: unknown;
  for (const line of stdout.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.is_error || event.type === 'turn.failed' || event.type === 'error') throw Error('Agent failed');
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') answer = event.item.text;
    else if ('summary' in event) answer = event;
  }
  return typeof answer === 'string' ? JSON.parse(answer) : answer;
}

function execute(file: string, provider: Provider, input: string, cwd: string, timeoutMs: number) {
  const args =
    provider === 'codex'
      ? [
          'exec',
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
          '-',
        ]
      : [
          '-p',
          '--output-format',
          'json',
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
    // Keep prompts off the process list. Kill the whole CLI process group on timeout,
    // including any native executable launched by an npm wrapper.
    const detached = process.platform !== 'win32';
    const child = spawn(file, args, { cwd, detached, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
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
    child.stdin.end(input);
  });
}

export function createAgentBridge(path = process.env.PATH ?? '', timeoutMs = 30_000) {
  let cache: Promise<Map<Provider, string>> | undefined;
  async function detect() {
    const files = new Map<Provider, string>();
    for (const name of names) {
      const file = await executable(name, path);
      if (file) files.set(name, file);
    }
    return files;
  }
  const installed = () => (cache ??= detect());
  return {
    async status() {
      const providers = [...(await installed()).keys()];
      return { available: !!providers.length, providers, active: providers[0] ?? 'smart' };
    },
    async invoke(provider: Provider | 'auto', input: string) {
      const files = await installed();
      const active = provider === 'auto' ? files.keys().next().value : provider;
      const file = active && files.get(active);
      if (!active || !file) throw Error('Agent not installed');
      const cwd = await mkdtemp(join(tmpdir(), 'lookroom-agent-'));
      try {
        const output = await execute(file, active, input, cwd, timeoutMs);
        return { engine: active, result: parseOutput(active, output) };
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  };
}
