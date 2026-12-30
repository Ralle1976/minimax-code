import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { closeLocalRuntimeDb } from '../../src/persistence/db.js';
import type { LocalTurnDiffRecord } from '../../src/persistence/ports.js';
import { SqliteLocalTurnDiffStore } from '../../src/persistence/sqlite-persistence.js';
import type { LocalSessionRecord } from '../../src/sessions/controller.js';
import { LocalTurnDiffRewindCapability } from '../../src/turns/diff-rewind.js';
import {
  applyLocalTurnDiffSnapshotMutation,
  LocalTurnFileChangeCaptureService,
} from '../../src/turns/file-changes.js';

const SESSION_ID = 'interleaved-session';
const TURN_ID = 'turn-1';
const INITIAL = 'export const color = "blue";\nexport const pageSize = 10;\n';
const AFTER_BOTH_EDITS = 'export const color = "green";\nexport const pageSize = 20;\n';
const AFTER_MANUAL_SAVE = `${AFTER_BOTH_EDITS}// manual note\n`;

let root: string;
let workspaceDir: string;
let dataDir: string;
let filePath: string;
let store: SqliteLocalTurnDiffStore;
let capture: LocalTurnFileChangeCaptureService;
let sequence = 0;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'turn-diff-interleaved-'));
  workspaceDir = path.join(root, 'work');
  dataDir = path.join(root, 'state');
  filePath = path.join(workspaceDir, 'view.ts');
  await mkdir(workspaceDir, { recursive: true });
  await writeFile(filePath, INITIAL, 'utf8');
  store = new SqliteLocalTurnDiffStore(dataDir);
  capture = new LocalTurnFileChangeCaptureService(store, {
    nowMs: () => Date.now(),
    makeId: (prefix) => `${prefix}_${(sequence += 1)}`,
  });
  const session = {
    sessionId: SESSION_ID,
    workspaceDir,
    agentName: 'agent',
  } as unknown as LocalSessionRecord;
  await capture.begin(session, TURN_ID);
});

afterEach(async () => {
  closeLocalRuntimeDb(dataDir);
  await rm(root, { recursive: true, force: true });
});

/** Runs one agent edit through the same capture hooks the runtime registers. */
async function agentEdit(toolCallId: string, edit: (current: string) => string): Promise<void> {
  const input = {
    sessionId: SESSION_ID,
    agentName: 'agent',
    turnId: TURN_ID,
    toolName: 'edit',
    toolCallId,
    toolArgs: { file_path: filePath },
  };
  await capture.captureToolUseStart(input);
  await writeFile(filePath, edit(await readFile(filePath, 'utf8')), 'utf8');
  await capture.captureToolUseFinish(input);
}

async function finalize(): Promise<LocalTurnDiffRecord> {
  const result = await capture.finalizeLatestPending(SESSION_ID, {
    turnId: TURN_ID,
    assistantMessageId: 'assistant-1',
  });
  expect(result.captured).toBe(true);
  const [record] = await store.listBySession(SESSION_ID);
  if (!record) throw new Error('Expected a finalized turn diff record');
  return record;
}

const selection = { sessionId: SESSION_ID, partiallyRetainedTurnIds: [] as const };

describe('turn diff rewind with an outside change between two edits', () => {
  it('records the interleaved turn as not safely revertible', async () => {
    await agentEdit('call-1', (text) => text.replace('blue', 'green'));
    await appendFile(filePath, '// manual note\n', 'utf8');
    await agentEdit('call-2', (text) => text.replace('10', '20'));

    const record = await finalize();

    expect(record.undo?.[0]?.interleavedExternalWrite).toBe(true);
  });

  it('skips the file and keeps the manual save when rewinding', async () => {
    await agentEdit('call-1', (text) => text.replace('blue', 'green'));
    await appendFile(filePath, '// manual note\n', 'utf8');
    await agentEdit('call-2', (text) => text.replace('10', '20'));
    await finalize();

    const rewind = new LocalTurnDiffRewindCapability(store);
    const preview = await rewind.preview({ ...selection, turnIds: [TURN_ID] });
    expect(preview.turns[0]?.files).toEqual([
      { file: 'view.ts', action: 'modified', status: 'skipped' },
    ]);

    await rewind.preflight({ ...selection, operationId: 'op-1', fullyDeletedTurnIds: [TURN_ID] });
    const receipt = await rewind.apply({ sessionId: SESSION_ID, operationId: 'op-1' });

    expect(receipt.revertedTurnIds).toEqual([]);
    expect(await readFile(filePath, 'utf8')).toBe(AFTER_MANUAL_SAVE);
  });

  it('refuses the snapshot mutation path instead of restoring the turn start', async () => {
    await agentEdit('call-1', (text) => text.replace('blue', 'green'));
    await appendFile(filePath, '// manual note\n', 'utf8');
    await agentEdit('call-2', (text) => text.replace('10', '20'));
    const record = await finalize();

    const result = await applyLocalTurnDiffSnapshotMutation(record, 'revert');

    expect(result).toEqual({ success: false, reason: 'conflict' });
    expect(await readFile(filePath, 'utf8')).toBe(AFTER_MANUAL_SAVE);
  });

  it('still rewinds a turn whose captures chain without an outside change', async () => {
    await agentEdit('call-1', (text) => text.replace('blue', 'green'));
    await agentEdit('call-2', (text) => text.replace('10', '20'));
    const record = await finalize();
    expect(record.undo?.[0]?.interleavedExternalWrite).toBeUndefined();

    const rewind = new LocalTurnDiffRewindCapability(store);
    const preview = await rewind.preview({ ...selection, turnIds: [TURN_ID] });
    expect(preview.turns[0]?.files).toEqual([
      { file: 'view.ts', action: 'modified', status: 'ready' },
    ]);

    await rewind.preflight({ ...selection, operationId: 'op-2', fullyDeletedTurnIds: [TURN_ID] });
    const receipt = await rewind.apply({ sessionId: SESSION_ID, operationId: 'op-2' });

    expect(receipt.revertedTurnIds).toEqual([TURN_ID]);
    expect(await readFile(filePath, 'utf8')).toBe(INITIAL);
  });
});
