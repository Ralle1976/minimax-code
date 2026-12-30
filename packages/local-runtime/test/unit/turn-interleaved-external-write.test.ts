import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { closeLocalRuntimeDb } from '../../src/persistence/db.js';
import type {
  LocalTurnDiffRecord,
  LocalTurnDiffSnapshotEntry,
  LocalTurnDiffStore,
  LocalTurnDiffToolCapture,
  LocalTurnDiffTurn,
} from '../../src/persistence/ports.js';
import { SqliteLocalTurnDiffStore } from '../../src/persistence/sqlite-persistence.js';
import type { LocalSessionRecord } from '../../src/sessions/controller.js';
import { mutateLocalTurnDiff } from '../../src/turns/diff-api.js';
import { LocalTurnDiffCapability } from '../../src/turns/diff-capability.js';
import { LocalTurnDiffRewindCapability } from '../../src/turns/diff-rewind.js';
import { LocalTurnFileChangeCaptureService } from '../../src/turns/file-changes.js';

const SESSION_ID = 'interleaved-session';
const TURN_ID = 'interleaved-turn';
const MESSAGE_ID = 'interleaved-message';

let root: string;
let workspaceDir: string;
let dataDir: string;
let store: SqliteLocalTurnDiffStore;
let capture: LocalTurnFileChangeCaptureService;
let rewind: LocalTurnDiffRewindCapability;
let operationSeq = 0;

function session(): LocalSessionRecord {
  return { sessionId: SESSION_ID, agentName: 'tester', workspaceDir } as LocalSessionRecord;
}

function absolute(file: string): string {
  return path.join(workspaceDir, file);
}

async function read(file: string): Promise<string> {
  return readFile(absolute(file), 'utf8');
}

async function seed(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(absolute(file)), { recursive: true });
  await writeFile(absolute(file), content, 'utf8');
}

/** One tool call: snapshot before, apply the tool's own write, snapshot after. */
async function toolCall(toolCallId: string, toolName: string, file: string, content: string) {
  const input = {
    sessionId: SESSION_ID,
    turnId: TURN_ID,
    toolName,
    toolCallId,
    toolArgs: { file_path: absolute(file) },
  };
  await capture.captureToolUseStart(input);
  await writeFile(absolute(file), content, 'utf8');
  await capture.captureToolUseFinish(input);
}

/** A write the turn never tracked — the user's editor, an IDE, another process. */
async function externalAppend(file: string, content: string): Promise<void> {
  await appendFile(absolute(file), content, 'utf8');
}

async function finalizeTurn(): Promise<void> {
  const result = await capture.finalizeLatestPending(SESSION_ID, {
    assistantMessageId: MESSAGE_ID,
    turnId: TURN_ID,
  });
  expect(result.captured).toBe(true);
}

async function rewindTurn() {
  const operationId = `op-${(operationSeq += 1)}`;
  await rewind.preflight({
    operationId,
    sessionId: SESSION_ID,
    fullyDeletedTurnIds: [TURN_ID],
    partiallyRetainedTurnIds: [],
  });
  return rewind.apply({ operationId, sessionId: SESSION_ID });
}

async function previewTurn() {
  return rewind.preview({
    sessionId: SESSION_ID,
    turnIds: [TURN_ID],
    partiallyRetainedTurnIds: [],
  });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'turn-interleaved-'));
  workspaceDir = path.join(root, 'workspace');
  dataDir = path.join(root, 'data');
  await mkdir(workspaceDir, { recursive: true });
  store = new SqliteLocalTurnDiffStore(dataDir);
  capture = new LocalTurnFileChangeCaptureService(store, {
    nowMs: () => Date.now(),
    makeId: (prefix) => `${prefix}-${(operationSeq += 1)}`,
  });
  rewind = new LocalTurnDiffRewindCapability(store);
  await capture.begin(session(), TURN_ID);
});

afterEach(async () => {
  closeLocalRuntimeDb(dataDir);
  await rm(root, { recursive: true, force: true });
});

describe('interleaved external writes inside a turn', () => {
  it('keeps a manual edit made between two Edits of the same file', async () => {
    await seed('notes.txt', 'alpha\n');
    await toolCall('call-1', 'edit', 'notes.txt', 'alpha\nbeta\n');
    await externalAppend('notes.txt', 'manual\n');
    await toolCall('call-2', 'edit', 'notes.txt', 'alpha\nbeta\nmanual\ngamma\n');
    await finalizeTurn();

    const record = await store.getByTurn(SESSION_ID, TURN_ID);
    expect(record?.undo?.find((entry) => entry.file === 'notes.txt')?.interleavedExternalWrite).toBe(
      true,
    );

    const preview = await previewTurn();
    expect(preview.turns[0]?.files.find((file) => file.file === 'notes.txt')?.status).toBe(
      'skipped',
    );

    await rewindTurn();

    expect(await read('notes.txt')).toBe('alpha\nbeta\nmanual\ngamma\n');
  });

  it('keeps a file created by Write when the user edits it before the next Edit', async () => {
    await toolCall('call-1', 'write', 'fresh.txt', 'created\n');
    await externalAppend('fresh.txt', 'manual\n');
    await toolCall('call-2', 'edit', 'fresh.txt', 'created\nmanual\nsecond\n');
    await finalizeTurn();

    await rewindTurn();

    expect(await read('fresh.txt')).toBe('created\nmanual\nsecond\n');
  });

  it('rewinds unrelated files of the same turn and protects the conflicted one', async () => {
    await seed('clean.txt', 'one\n');
    await seed('mixed.txt', 'x\n');
    await toolCall('call-1', 'edit', 'clean.txt', 'one\ntwo\n');
    await toolCall('call-2', 'edit', 'mixed.txt', 'x\ny\n');
    await externalAppend('mixed.txt', 'manual\n');
    await toolCall('call-3', 'edit', 'mixed.txt', 'x\ny\nmanual\nz\n');
    await finalizeTurn();

    await rewindTurn();

    expect(await read('clean.txt')).toBe('one\n');
    expect(await read('mixed.txt')).toBe('x\ny\nmanual\nz\n');
  });

  it('refuses a turn diff revert that would drop the manual edit', async () => {
    await seed('notes.txt', 'alpha\n');
    await toolCall('call-1', 'edit', 'notes.txt', 'alpha\nbeta\n');
    await externalAppend('notes.txt', 'manual\n');
    await toolCall('call-2', 'edit', 'notes.txt', 'alpha\nbeta\nmanual\ngamma\n');
    await finalizeTurn();

    const outcome = await mutateLocalTurnDiff({
      diffStore: store,
      sessionId: SESSION_ID,
      action: 'revert',
      nowMs: () => Date.now(),
    });

    expect(outcome.status).toBe(409);
    expect(await read('notes.txt')).toBe('alpha\nbeta\nmanual\ngamma\n');
  });

  it('leaves the manual edit alone when Fork rewinds a dropped turn', async () => {
    await seed('notes.txt', 'alpha\n');
    await toolCall('call-1', 'edit', 'notes.txt', 'alpha\nbeta\n');
    await externalAppend('notes.txt', 'manual\n');
    await toolCall('call-2', 'edit', 'notes.txt', 'alpha\nbeta\nmanual\ngamma\n');
    await finalizeTurn();

    const targetWorkspaceDir = path.join(root, 'fork-workspace');
    await mkdir(targetWorkspaceDir, { recursive: true });
    await writeFile(
      path.join(targetWorkspaceDir, 'notes.txt'),
      'alpha\nbeta\nmanual\ngamma\n',
      'utf8',
    );

    await new LocalTurnDiffCapability(store).forkPrefix({
      operationId: 'fork-op',
      sourceSessionId: SESSION_ID,
      targetSessionId: 'fork-session',
      targetWorkspaceDir,
      retainedTurnIds: [],
      rewindTargetWorkspace: true,
    });

    expect(await readFile(path.join(targetWorkspaceDir, 'notes.txt'), 'utf8')).toBe(
      'alpha\nbeta\nmanual\ngamma\n',
    );
  });

  it('still refuses to rewind when the manual edit lands after the turn ended', async () => {
    await seed('notes.txt', 'alpha\n');
    await toolCall('call-1', 'edit', 'notes.txt', 'alpha\nbeta\n');
    await toolCall('call-2', 'edit', 'notes.txt', 'alpha\nbeta\ngamma\n');
    await finalizeTurn();

    const record = await store.getByTurn(SESSION_ID, TURN_ID);
    expect(record?.undo?.find((entry) => entry.file === 'notes.txt')?.interleavedExternalWrite).toBe(
      undefined,
    );

    await externalAppend('notes.txt', 'manual\n');
    await rewindTurn();

    expect(await read('notes.txt')).toBe('alpha\nbeta\ngamma\nmanual\n');
  });
});
