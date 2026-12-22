import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type {
  LocalTurnDiffRecord,
  LocalTurnDiffSnapshotEntry,
  LocalTurnDiffStore,
  LocalTurnDiffToolCapture,
  LocalTurnDiffTurn,
} from '../../src/persistence/ports.js';
import { LocalTurnFileChangeCaptureService } from '../../src/turns/file-changes.js';

const SESSION_ID = 'interleaved-merge-session';
const TURN_ID = 'interleaved-merge-turn';
const MESSAGE_ID = 'interleaved-merge-message';
const WORKSPACE_DIR = '/workspace';

function snapshot(file: string, content?: string): LocalTurnDiffSnapshotEntry {
  if (content === undefined) return { file, exists: false };
  return {
    file,
    exists: true,
    hash: createHash('sha256').update(content).digest('hex'),
    sizeBytes: Buffer.byteLength(content),
    content,
  };
}

function captureOf(input: {
  toolCallId: string;
  sequence: number;
  createdAtMs: number;
  completedAtMs: number;
  before?: string;
  after?: string;
}): LocalTurnDiffToolCapture {
  return {
    captureId: `cap-${input.toolCallId}`,
    turnId: TURN_ID,
    sessionId: SESSION_ID,
    toolCallId: input.toolCallId,
    toolName: 'edit',
    sequence: input.sequence,
    paths: ['notes.txt'],
    before: [snapshot('notes.txt', input.before)],
    after: [snapshot('notes.txt', input.after)],
    status: 'completed',
    createdAtMs: input.createdAtMs,
    completedAtMs: input.completedAtMs,
  };
}

/** Serves hand-built captures so the merge rule can be driven with exact timings. */
class StubCaptureStore implements LocalTurnDiffStore {
  readonly records: LocalTurnDiffRecord[] = [];

  constructor(private readonly captures: LocalTurnDiffToolCapture[]) {}

  createTurn(): Promise<void> {
    return Promise.resolve();
  }
  getPendingTurn(): Promise<LocalTurnDiffTurn> {
    return Promise.resolve({
      turnId: TURN_ID,
      sessionId: SESSION_ID,
      agentName: 'tester',
      workspaceDir: WORKSPACE_DIR,
      createdAtMs: 0,
      status: 'pending',
    });
  }
  createToolCapture(): Promise<boolean> {
    throw new Error('not used');
  }
  completeToolCapture(): Promise<boolean> {
    throw new Error('not used');
  }
  markToolCaptureAmbiguous(): Promise<void> {
    throw new Error('not used');
  }
  getStartedToolCapture(): Promise<undefined> {
    throw new Error('not used');
  }
  listCompletedToolCaptures(): Promise<LocalTurnDiffToolCapture[]> {
    return Promise.resolve(this.captures);
  }
  markTurnFinalized(): Promise<void> {
    return Promise.resolve();
  }
  markOtherPendingTurnsFinalized(): Promise<void> {
    return Promise.resolve();
  }
  upsert(record: LocalTurnDiffRecord): Promise<void> {
    this.records.push(record);
    return Promise.resolve();
  }
  getByTurn(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  getByAssistantMessage(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  getByChangeSetId(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  latestForSession(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  listBySession(): Promise<LocalTurnDiffRecord[]> {
    return Promise.resolve(this.records);
  }
  updateStatus(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  getRewindOperation(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  putRewindPlan(): Promise<void> {
    return Promise.resolve();
  }
  putRewindReceipt(): Promise<void> {
    return Promise.resolve();
  }
  deleteTurns(): Promise<void> {
    return Promise.resolve();
  }
  deleteSession(): Promise<void> {
    return Promise.resolve();
  }
}

async function mergeWith(captures: LocalTurnDiffToolCapture[]) {
  const stub = new StubCaptureStore(captures);
  const service = new LocalTurnFileChangeCaptureService(stub, {
    nowMs: () => 0,
    makeId: (prefix) => `${prefix}-stub`,
  });
  const result = await service.finalizeLatestPending(SESSION_ID, {
    assistantMessageId: MESSAGE_ID,
    turnId: TURN_ID,
  });
  expect(result.captured).toBe(true);
  return stub.records[0]?.undo?.find((entry) => entry.file === 'notes.txt');
}

describe('interleaved external write detection', () => {
  it('flags a sequential capture whose before snapshot changed', async () => {
    const entry = await mergeWith([
      captureOf({
        toolCallId: 'call-1',
        sequence: 1,
        createdAtMs: 0,
        completedAtMs: 100,
        before: 'alpha\n',
        after: 'alpha\nbeta\n',
      }),
      captureOf({
        toolCallId: 'call-2',
        sequence: 2,
        createdAtMs: 200,
        completedAtMs: 300,
        before: 'alpha\nbeta\nmanual\n',
        after: 'alpha\nbeta\nmanual\ngamma\n',
      }),
    ]);
    expect(entry?.interleavedExternalWrite).toBe(true);
  });

  it('does not flag captures that overlapped while the earlier tool was still writing', async () => {
    const entry = await mergeWith([
      captureOf({
        toolCallId: 'call-1',
        sequence: 1,
        createdAtMs: 0,
        completedAtMs: 100,
        before: 'alpha\n',
        after: 'alpha\nbeta\n',
      }),
      captureOf({
        toolCallId: 'call-2',
        sequence: 2,
        createdAtMs: 10,
        completedAtMs: 300,
        before: 'alpha\n',
        after: 'alpha\nbeta\ngamma\n',
      }),
    ]);
    expect(entry?.interleavedExternalWrite).toBe(undefined);
  });

  it('does not flag an untouched handoff between two captures', async () => {
    const entry = await mergeWith([
      captureOf({
        toolCallId: 'call-1',
        sequence: 1,
        createdAtMs: 0,
        completedAtMs: 100,
        before: 'alpha\n',
        after: 'alpha\nbeta\n',
      }),
      captureOf({
        toolCallId: 'call-2',
        sequence: 2,
        createdAtMs: 200,
        completedAtMs: 300,
        before: 'alpha\nbeta\n',
        after: 'alpha\nbeta\ngamma\n',
      }),
    ]);
    expect(entry?.interleavedExternalWrite).toBe(undefined);
  });

  it('flags a created file that was edited before the next tool touched it', async () => {
    const entry = await mergeWith([
      captureOf({
        toolCallId: 'call-1',
        sequence: 1,
        createdAtMs: 0,
        completedAtMs: 100,
        after: 'created\n',
      }),
      captureOf({
        toolCallId: 'call-2',
        sequence: 2,
        createdAtMs: 200,
        completedAtMs: 300,
        before: 'created\nmanual\n',
        after: 'created\nmanual\nsecond\n',
      }),
    ]);
    expect(entry?.interleavedExternalWrite).toBe(true);
  });
});
