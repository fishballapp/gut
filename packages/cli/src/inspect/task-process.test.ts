// A real task process: forked from this CLI, its runs reach the session over IPC, and a restart
// starts the task again from its current code.

import { type ChildProcess, fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InspectorEvent } from '@gut.run/core/inspector';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHILD_ENV } from './ipc.ts';
import { createSession, type TaskLink } from './session.ts';
import { forkTask } from './task-process.ts';

const ENTRY = fileURLToPath(new URL('../bin/cli.ts', import.meta.url));
const CORE = import.meta.resolve('@gut.run/core');

let dir: string;
let file: string;
let events: InspectorEvent[];
let warnings: string[];
let session: ReturnType<typeof createSession> | undefined;
let eventSignal = Promise.withResolvers<void>();
const rawChildren: ChildProcess[] = [];

/** Writes the task: one run whose context carries `label`, done once its one op has run. */
const writeTask = (label: string) =>
  writeFile(
    file,
    `import { initGut, op } from ${JSON.stringify(CORE)};
const { runTask } = await initGut();
let count = 0;
await runTask(
  'Add once',
  async () => ({ context: { goal: 'Add once', label: ${JSON.stringify(label)} }, ops: { add: op('Add one', () => { count += 1; }) } }),
  { isGoalAchieved: () => count > 0 },
);
`,
  );

/** An open decision's id and what it is, or undefined when none waits. */
const openDecision = () => {
  const resolved = new Set(events.flatMap(e => (e.type === 'decision.resolved' ? [e.id] : [])));
  return events.findLast(e => e.type === 'decision.pending' && !resolved.has(e.id));
};

/** Answers whatever waits, the way a person would, until `done`. */
const playUntil = async (done: () => boolean) => {
  const activeSession = session;
  if (activeSession === undefined) throw new Error('session not started');
  while (!done()) {
    const decision = openDecision();
    if (decision?.type !== 'decision.pending') {
      await eventSignal.promise;
      continue;
    }
    const { on } = decision;
    if (on.kind === 'step') {
      await activeSession.act({ type: 'run', decision: decision.id });
      continue;
    }
    const turn = events.findLast(
      e => e.type === 'turn.asked' && e.runId === decision.runId && e.turn === on.turn,
    );
    if (turn?.type !== 'turn.asked') throw new Error('a turn waits with no question');
    const answers = Object.fromEntries(
      Object.entries(turn.request.questions).map(([key, question]) => [
        key,
        Object.keys(question.criteria)[0] ?? '',
      ]),
    );
    await activeSession.act({ type: 'answer', decision: decision.id, answers });
  }
};

/** Starts the session on the task file, with a real process for each start. */
const startSession = () => {
  const links: TaskLink[] = [];
  session = createSession({
    task: file,
    emit: event => {
      events.push(event);
      eventSignal.resolve();
      eventSignal = Promise.withResolvers<void>();
    },
    clear: () => events.splice(0),
    warn: message => warnings.push(message),
    readConfig: async () => {
      throw new Error('unused');
    },
    start: link => {
      links.push(link);
      return forkTask({ entry: ENTRY, file, args: ['5'], link, warn: m => warnings.push(m) });
    },
  });
  return links;
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gut-task-process-'));
  file = join(dir, 'task.gut.ts');
  events = [];
  warnings = [];
  session = undefined;
  eventSignal = Promise.withResolvers<void>();
});

afterEach(async () => {
  await session?.stop();
  session = undefined;
  for (const child of rawChildren.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
  }
  await rm(dir, { recursive: true });
});

describe('a task in its own process', () => {
  it('reaches the session: its runs, its questions, and its end', async () => {
    await writeTask('first');
    startSession();
    await playUntil(() => events.some(e => e.type === 'session.ended'));

    expect(events.find(e => e.type === 'run.started')).toMatchObject({ name: 'Add once' });
    expect(events.find(e => e.type === 'round.observed')).toMatchObject({
      context: { label: 'first' },
    });
    expect(events.some(e => e.type === 'run.ended')).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'session.ended' });
    expect(warnings.filter(line => line.includes('dropped'))).toEqual([]);
  }, 30_000);

  it('restarts from the task as it is now, mid-run', async () => {
    await writeTask('first');
    startSession();
    await playUntil(() => events.some(e => e.type === 'decision.pending'));

    // The task's code is edited while its run waits in Step; the restart loads the edit.
    await writeTask('second');
    await session?.act({ type: 'restart' });
    expect(events.at(0)).toMatchObject({ type: 'session.started', mode: 'step' });
    await playUntil(() => events.some(e => e.type === 'round.observed'));

    expect(events.find(e => e.type === 'round.observed')).toMatchObject({
      context: { label: 'second' },
    });
    expect(events.filter(e => e.type === 'run.started')).toHaveLength(1);
  }, 30_000);

  it('restarts after the task has ended, and runs it again', async () => {
    await writeTask('first');
    startSession();
    await playUntil(() => events.some(e => e.type === 'session.ended'));

    await session?.act({ type: 'restart' });
    await playUntil(() => events.some(e => e.type === 'session.ended'));

    expect(events.filter(e => e.type === 'run.ended')).toHaveLength(1);
    expect(events.filter(e => e.type === 'session.ended')).toHaveLength(1);
  }, 30_000);

  it('ends the session when the task exits on its own', async () => {
    await writeFile(file, 'process.exit(3);\n');
    startSession();
    await playUntil(() => events.some(e => e.type === 'session.ended'));

    expect(events.at(-1)).toEqual({
      type: 'session.ended',
      error: "the task's process stopped (code 3) before it finished",
    });
  }, 30_000);
});

/** A task process forked directly, so the test holds its channel itself. */
const forkRaw = () => {
  const child = fork(ENTRY, ['run', '--', file], {
    env: { ...process.env, [CHILD_ENV]: '1' },
    execArgv: process.execArgv,
  });
  rawChildren.push(child);
  return child;
};

/** Resolves once the child has said its task ended. */
const sawEnd = (child: ReturnType<typeof forkRaw>) =>
  new Promise<void>(resolve => {
    child.on('message', message => {
      if (typeof message === 'object' && message !== null && 'kind' in message) {
        if (message.kind === 'end') resolve();
      }
    });
  });

const readSocketReply = (port: number) =>
  new Promise<string>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      received += chunk;
    });
    socket.on('end', () => resolve(received));
    socket.on('error', reject);
  });

describe('the task process after the task ends', () => {
  it('exits by itself when nothing of the task is left running', async () => {
    await writeFile(file, 'export {};\n');
    const child = forkRaw();
    const exited = once(child, 'exit');
    await sawEnd(child);
    await exited;
    expect(child.exitCode).toBe(0);
  }, 30_000);

  it('stays while the task keeps a handle open, and exits when the CLI goes away', async () => {
    const portFile = join(dir, 'port');
    await writeFile(
      file,
      `import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
const server = createServer(socket => socket.end('alive'));
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (address === null || typeof address === 'string') throw new Error('no port');
writeFileSync(${JSON.stringify(portFile)}, String(address.port));
`,
    );
    const child = forkRaw();
    await sawEnd(child);
    const port = Number(await readFile(portFile, 'utf8'));
    expect(await readSocketReply(port)).toBe('alive');
    expect(child.exitCode).toBeNull();
    const exited = once(child, 'exit');
    child.disconnect();
    await exited;
  }, 30_000);
});
