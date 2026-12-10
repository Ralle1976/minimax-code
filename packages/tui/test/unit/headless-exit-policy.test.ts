import { describe, expect, it } from 'vitest';

import { createExecResult } from '../../src/headless/contract.js';
import {
  MINIMAX_CODE_EXEC_EXIT_CODES,
  TuiExecError,
  exitCodeForExecError,
  exitCodeForExecResult,
} from '../../src/headless/exit-policy.js';

const ids = { sessionId: 'session-1', turnId: 'turn-1', durationMs: 10 };

function execResult(status: string, extra: Record<string, unknown> = {}) {
  return createExecResult(
    { ...ids, status, ...extra } as never,
    { runId: 'run-1' },
  );
}

describe('mcode exec exit code taxonomy', () => {
  it('pins the frozen CLI exit codes', () => {
    expect(MINIMAX_CODE_EXEC_EXIT_CODES).toEqual({
      success: 0,
      invocation: 2,
      config: 3,
      runtime: 4,
      timeout: 6,
      limit: 7,
      internal: 70,
      cancelled: 130,
      brokenPipe: 141,
    });
    expect(Object.isFrozen(MINIMAX_CODE_EXEC_EXIT_CODES)).toBe(true);
  });
});

describe('exitCodeForExecResult', () => {
  it('maps every terminal status deterministically', () => {
    expect(exitCodeForExecResult(execResult('succeeded'))).toBe(0);
    expect(exitCodeForExecResult(execResult('timeout'))).toBe(6);
    expect(exitCodeForExecResult(execResult('cancelled'))).toBe(130);
    expect(exitCodeForExecResult(execResult('limit_exceeded'))).toBe(7);
  });

  it('maps failure error categories, defaulting to runtime', () => {
    expect(
      exitCodeForExecResult(execResult('failed', {
        error: { category: 'config', code: 'CONFIG_INVALID', message: 'bad config' },
      })),
    ).toBe(3);
    expect(
      exitCodeForExecResult(execResult('failed', {
        error: { category: 'internal', code: 'UNEXPECTED', message: 'crash' },
      })),
    ).toBe(70);
    expect(
      exitCodeForExecResult(execResult('failed', {
        error: { category: 'runtime', code: 'PROVIDER_DOWN', message: 'no provider' },
      })),
    ).toBe(4);
    expect(exitCodeForExecResult(execResult('failed'))).toBe(4);
  });
});

describe('exitCodeForExecError', () => {
  it('maps TuiExecError kinds onto the taxonomy', () => {
    for (const [kind, code] of [
      ['invocation', 2],
      ['config', 3],
      ['runtime', 4],
      ['timeout', 6],
      ['internal', 70],
      ['cancelled', 130],
      ['brokenPipe', 141],
    ] as const) {
      expect(exitCodeForExecError(new TuiExecError(kind, 'boom'))).toBe(code);
    }
  });

  it('falls back to internal for non-exec errors', () => {
    expect(exitCodeForExecError(new Error('unexpected'))).toBe(70);
    expect(exitCodeForExecError(undefined)).toBe(70);
  });
});

describe('TuiExecError retryability contract', () => {
  it('marks runtime errors retryable and everything else not', () => {
    expect(new TuiExecError('runtime', 'transient').retryable).toBe(true);
    expect(new TuiExecError('config', 'bad config').retryable).toBe(false);
    expect(new TuiExecError('invocation', 'bad args').retryable).toBe(false);
    expect(new TuiExecError('internal', 'crash').retryable).toBe(false);
  });

  it('lets callers override the default explicitly', () => {
    expect(new TuiExecError('runtime', 'no retry', { retryable: false }).retryable).toBe(false);
    expect(new TuiExecError('config', 'one retry', { retryable: true }).retryable).toBe(true);
  });

  it('carries the exec.<kind> failure code', () => {
    expect(new TuiExecError('brokenPipe', 'pipe closed').code).toBe('exec.brokenPipe');
  });
});

describe('Exec result retryability pins (EGM C4)', () => {
  it('keeps INTERACTION_NOT_AVAILABLE deterministic and non-retryable', () => {
    const result = createExecResult(
      { ...ids, status: 'awaiting-user-continuation', answer: null },
      { runId: 'run-1' },
    );
    expect(result.status).toBe('failed');
    expect(result.error).toMatchObject({
      category: 'runtime',
      code: 'INTERACTION_NOT_AVAILABLE',
      retryable: false,
    });
  });

  it('keeps STRUCTURED_OUTPUT_INVALID retryable despite being deterministic', () => {
    const result = createExecResult(
      { ...ids, status: 'succeeded', answer: 'not json' },
      { runId: 'run-1', outputSchema: { type: 'object' } },
    );
    expect(result.status).toBe('failed');
    expect(result.error).toMatchObject({
      category: 'runtime',
      code: 'STRUCTURED_OUTPUT_INVALID',
      retryable: true,
    });
  });
});
