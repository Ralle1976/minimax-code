import { describe, expect, it } from 'vitest';

import { createExecResult } from '../../src/headless/contract.js';
import type { ExecResult } from '../../src/headless/contract.js';
import { ExecEventProjector } from '../../src/headless/events.js';
import type { ExecEvent } from '../../src/headless/events.js';
import type { TuiModelReplacement } from '../../src/application/turn-run-outcome.js';
import type { TuiStreamEvent } from '../../src/runtime/stream-events.js';

type DeltaEvent = Extract<TuiStreamEvent, { type: 'delta' }>;

const ids = { runId: 'run-1', sessionId: 'mvs_x', turnId: 'turn-1' };

function assistantDelta(over: Partial<DeltaEvent> = {}): TuiStreamEvent {
  return { type: 'delta', role: 'assistant', messageId: 'm1', turnId: 'turn-1', ...over };
}

function completedMessage(): TuiStreamEvent {
  return { type: 'message', message: { id: 'm1', role: 'assistant', content: 'hi' } };
}

function execResult(status: 'succeeded' | 'failed'): ExecResult {
  return createExecResult(
    { sessionId: ids.sessionId, turnId: ids.turnId, status, answer: status === 'succeeded' ? 'hi' : null, durationMs: 20 },
    { runId: ids.runId },
  );
}

const modelReplacement = {
  requestedModel: { providerId: 'p1', modelId: 'model-a' },
  actualModel: { providerId: 'p1', modelId: 'model-b' },
  tier: 'requested',
  reason: 'explicit',
} as unknown as TuiModelReplacement;

function newProjector(resumed = false) {
  return new ExecEventProjector({ ...ids, resumed, nowMs: () => 5 });
}

function expectEnvelope(event: ExecEvent, sequence: number) {
  expect(event.schemaVersion).toBe(1);
  expect(event.sequence).toBe(sequence);
  expect(event.timestampMs).toBe(5);
  expect(event.runId).toBe(ids.runId);
  expect(event.sessionId).toBe(ids.sessionId);
  expect(event.turnId).toBe(ids.turnId);
}

describe('ExecEventProjector event envelope', () => {
  it('stamps every event with the versioned run identity and a per-run sequence', () => {
    const projector = newProjector();
    const events = projector.project(assistantDelta({ content: 'hi' }));
    expect(events.map((event) => event.type)).toEqual([
      'exec.started',
      'session.started',
      'turn.started',
      'item.started',
    ]);
    events.forEach((event, index) => expectEnvelope(event, index + 1));
    const [item] = events.slice(-1);
    expect(item).toMatchObject({ type: 'item.started', item: { id: 'm1:message', type: 'agent_message', contentDelta: 'hi' } });
  });

  it('announces a resumed run with session.resumed instead of session.started', () => {
    const events = newProjector(true).project(assistantDelta({ content: 'hi' }));
    expect(events[1]).toMatchObject({ type: 'session.resumed' });
  });

  it('emits the startup batch only once and never repeats it per item', () => {
    const projector = newProjector();
    projector.project(assistantDelta({ content: 'a' }));
    const events = projector.project(assistantDelta({ content: 'b' }));
    expect(events.map((event) => event.type)).toEqual(['item.updated']);
    expectEnvelope(events[0], 5);
  });
});

describe('ExecEventProjector item lifecycle', () => {
  it('streams item.started then item.updated for repeated deltas of one item', () => {
    const projector = newProjector();
    const [first] = projector.project(assistantDelta({ content: 'a' })).slice(-1);
    const [second] = projector.project(assistantDelta({ content: 'ab' })).slice(-1);
    expect(first).toMatchObject({ type: 'item.started', item: { id: 'm1:message' } });
    expect(second).toMatchObject({ type: 'item.updated', item: { id: 'm1:message' } });
  });

  it('closes an item exactly once with item.completed and full content', () => {
    const projector = newProjector();
    projector.project(assistantDelta({ content: 'hi' }));
    const [completed] = projector.project(completedMessage());
    expect(completed).toMatchObject({
      type: 'item.completed',
      item: { id: 'm1:message', type: 'agent_message', content: 'hi' },
    });
    expect(completed).not.toHaveProperty('item.contentDelta');
  });

  it('projects tool calls as dedicated tool_call items', () => {
    const projector = newProjector();
    const [started] = projector.project(
      assistantDelta({ toolCalls: [{ id: 't1', name: 'shell', input: { cmd: 'ls' } }] }),
    ).slice(-1);
    expect(started).toMatchObject({ type: 'item.started', item: { id: 't1', type: 'tool_call' } });
    const [completed] = projector.project({
      type: 'message',
      message: { id: 'm1', role: 'assistant', toolCalls: [{ id: 't1', name: 'shell', input: { cmd: 'ls' } }] },
    });
    expect(completed).toMatchObject({ type: 'item.completed', item: { id: 't1', type: 'tool_call' } });
  });
});

describe('ExecEventProjector terminal batch (EGM C6 order)', () => {
  it('emits turn.completed, then model.replaced, then exec.completed', () => {
    const projector = newProjector();
    projector.project(assistantDelta({ content: 'hi' }));
    const events = projector.complete({ ...execResult('succeeded'), modelReplacement });
    expect(events.map((event) => event.type)).toEqual([
      'turn.completed',
      'model.replaced',
      'exec.completed',
    ]);
    events.forEach((event, index) => expectEnvelope(event, 5 + index));
    const [turn, replaced, completed] = events;
    expect(turn).toMatchObject({ type: 'turn.completed', durationMs: 20 });
    expect(replaced).toMatchObject({ type: 'model.replaced', actualModel: { modelId: 'model-b' } });
    expect(completed).toMatchObject({ type: 'exec.completed', result: { status: 'succeeded' } });
  });

  it('emits turn.failed with the failure facts when the run failed', () => {
    const projector = newProjector();
    projector.project(assistantDelta({ content: 'hi' }));
    const events = projector.complete(execResult('failed'));
    expect(events.map((event) => event.type)).toEqual(['turn.failed', 'exec.completed']);
    expect(events[0]).toMatchObject({ type: 'turn.failed', status: 'failed' });
    expect(events[0]).not.toHaveProperty('model');
  });

  it('omits model.replaced when no model was replaced', () => {
    const projector = newProjector();
    projector.project(assistantDelta({ content: 'hi' }));
    const events = projector.complete(execResult('succeeded'));
    expect(events.map((event) => event.type)).toEqual(['turn.completed', 'exec.completed']);
  });

  it('collapses the startup batch into the completion batch when nothing streamed', () => {
    const events = newProjector().complete(execResult('succeeded'));
    expect(events.map((event) => event.type)).toEqual([
      'exec.started',
      'session.started',
      'turn.started',
      'turn.completed',
      'exec.completed',
    ]);
    events.forEach((event, index) => expectEnvelope(event, index + 1));
  });

  it('refuses events after completion and double completion', () => {
    const projector = newProjector();
    projector.complete(execResult('succeeded'));
    expect(() => projector.project(assistantDelta({ content: 'late' }))).toThrow(/exec\.completed/);
    expect(() => projector.complete(execResult('succeeded'))).toThrow(/more than once/);
  });
});

describe('per-run sequence contract (EGM C6)', () => {
  it('restarts the sequence for a new run so dedup keys must include the turn identity', () => {
    const first = newProjector();
    first.project(assistantDelta({ content: 'before resume' }));
    first.complete(execResult('succeeded'));

    const resumed = new ExecEventProjector({
      runId: 'run-2',
      sessionId: ids.sessionId,
      turnId: 'turn-2',
      resumed: true,
      nowMs: () => 6,
    });
    const events = resumed.project(assistantDelta({ content: 'after resume' }));
    expect(events[0].sequence).toBe(1);
    expect(events[0].turnId).toBe('turn-2');
    expect(events[1]).toMatchObject({ type: 'session.resumed' });
  });
});
