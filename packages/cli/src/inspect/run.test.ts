import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runInspected } from './run.ts';
import type { TaskProcess } from './session.ts';
import { forkTask } from './task-process.ts';

const ENTRY = fileURLToPath(new URL('../bin/cli.ts', import.meta.url));

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gut-run-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true });
});

describe('runInspected', () => {
  it('stops the task when the port is taken, so nothing keeps running', async () => {
    const file = join(dir, 'task.ts');
    // A referenced listening socket keeps the task process alive until stopped.
    await writeFile(
      file,
      "import { createServer } from 'node:net';\ncreateServer().listen(0, '127.0.0.1');\n",
    );
    // Tools that scan local ports connect here too, and an unread socket would keep `close` waiting.
    const taken = createServer(socket => socket.destroy());
    await new Promise<void>(resolve => taken.listen(0, '127.0.0.1', resolve));
    const address = taken.address();
    if (address === null || typeof address === 'string') throw new Error('no port');

    let spawned: TaskProcess | undefined;
    let isStopStarted = false;
    let isStopCompleted = false;

    try {
      await expect(
        runInspected(file, [], {
          entry: ENTRY,
          port: address.port,
          open: false,
          root: tmpdir(),
          start: link => {
            const child = forkTask({ entry: ENTRY, file, args: [], link, warn: () => {} });
            spawned = child;
            return {
              stop: async () => {
                isStopStarted = true;
                await child.stop();
                isStopCompleted = true;
              },
            };
          },
        }),
      ).rejects.toThrow(/EADDRINUSE/);
      expect(isStopStarted).toBe(true);
      expect(isStopCompleted).toBe(true);
    } finally {
      if (!isStopCompleted) await spawned?.stop();
      await new Promise(resolve => taken.close(resolve));
    }
  }, 30_000);
});
