import { fork, spawn } from 'node:child_process';
import { join } from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { createStudioServer } from './studio.js';
import { atomic, folder } from './workspace.js';
type Ready = { pid: number; url: string; studioAvailable: boolean };
export async function launch(root: string, port: number, host: string, background: boolean, open: boolean) {
  let ready: Ready;
  if (background) {
    const child = fork(
      new URL('./bin.js', import.meta.url),
      ['studio', '--cwd', root, '--port', String(port), '--host', host, '--no-open', '--json'],
      { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] },
    );
    ready = await new Promise<Ready>((done, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => reject(Error('Studio exited with code ' + code)));
      child.once('message', (msg: Ready & { error?: string }) =>
        msg.error ? reject(Error(msg.error)) : done(msg),
      );
    });
    child.disconnect();
    child.unref();
  } else {
    const server = await createStudioServer({ root, port, host });
    ready = { url: server.url, pid: process.pid, studioAvailable: server.studioAvailable };
    const file = join(folder(root), 'studio.json');
    try {
      await atomic(file, JSON.stringify(ready));
    } catch (e) {
      await server.close();
      throw e;
    }
    const stop = async () => {
      await server.close();
      if ((await readFile(file, 'utf8').catch(() => null)) === JSON.stringify(ready))
        await unlink(file).catch(() => {});
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.send?.(ready);
  }
  if (open) {
    const app =
      process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    const child = spawn(app, [ready.url], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  }
  return ready;
}
