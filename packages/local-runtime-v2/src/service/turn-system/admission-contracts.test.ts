import { describe, expect, it } from 'vitest';

import type { AppDb } from '../../infra/db/client.js';
import { composeTurnAdmissionPolicies } from './admission-contracts.js';
import type {
  TurnAdmissionCandidate,
  TurnAdmissionPolicy,
  TurnAdmissionRejectionReason,
} from './admission-contracts.js';

// Composition forwards the transaction handle opaquely; the handle itself is
// owned by TurnSystem persistence and stays out of these unit tests.
const db = undefined as unknown as AppDb;

const candidate: TurnAdmissionCandidate = {
  sessionId: 'mvs_0123456789abcdef0123456789abcdef',
  candidateCreatedAtMs: 1,
};

function recordingPolicy(
  name: string,
  rejection: TurnAdmissionRejectionReason | undefined,
  calls: string[],
): TurnAdmissionPolicy {
  return {
    applyInTransaction(_db, input) {
      calls.push(name);
      expect(input).toBe(candidate);
      return rejection;
    },
  };
}

describe('Turn admission policy composition', () => {
  it('admits when no product policy objects', () => {
    expect(composeTurnAdmissionPolicies().applyInTransaction(db, candidate)).toBeUndefined();
  });

  it('evaluates product policies in order and returns the first rejection (short-circuit)', () => {
    const calls: string[] = [];
    const composed = composeTurnAdmissionPolicies(
      recordingPolicy('first', undefined, calls),
      recordingPolicy('second', 'active-turn', calls),
      recordingPolicy('third', 'compaction-active', calls),
    );
    expect(composed.applyInTransaction(db, candidate)).toBe('active-turn');
    expect(calls).toEqual(['first', 'second']);
  });

  it('propagates policy-scoped rejections with the policy: prefix', () => {
    const calls: string[] = [];
    const composed = composeTurnAdmissionPolicies(
      recordingPolicy('scoped', 'policy:seat-limit', calls),
    );
    expect(composed.applyInTransaction(db, candidate)).toBe('policy:seat-limit');
  });

  it('hands the same immutable candidate facts to every policy', () => {
    const frozen = Object.freeze({
      ...candidate,
      queueIngress: Object.freeze({
        claimId: 'claim-1',
        itemId: 'item-1',
        provenance: Object.freeze({}),
      }),
    });
    const seen: TurnAdmissionCandidate[] = [];
    const composed = composeTurnAdmissionPolicies({
      applyInTransaction(_db, input) {
        seen.push(input);
        return undefined;
      },
    });
    const admissionCandidate = { ...frozen };
    composed.applyInTransaction(db, admissionCandidate);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(admissionCandidate);
    expect(admissionCandidate).toEqual(frozen);
  });
});
