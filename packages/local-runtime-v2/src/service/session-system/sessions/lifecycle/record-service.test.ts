import { describe, expect, it } from 'vitest';

import { createRuntimeSessionId, isRuntimeSessionId } from './record-service.js';

describe('Runtime Session identity contract (EGM C1)', () => {
  it('generates creator-reservable identities in the runtime shape', () => {
    const id = createRuntimeSessionId();
    expect(id).toMatch(/^mvs_[0-9a-f]{32}$/);
    expect(isRuntimeSessionId(id)).toBe(true);
    expect(createRuntimeSessionId()).not.toBe(id);
  });

  it('accepts exactly the runtime shape and rejects everything else', () => {
    expect(isRuntimeSessionId('mvs_' + 'a'.repeat(32))).toBe(true);
    expect(isRuntimeSessionId('mvs_' + '0'.repeat(31))).toBe(false);
    expect(isRuntimeSessionId('mvs_' + '0'.repeat(33))).toBe(false);
    expect(isRuntimeSessionId('mvs_' + 'g'.repeat(32))).toBe(false);
    expect(isRuntimeSessionId('MVS_' + 'a'.repeat(32))).toBe(false);
    expect(isRuntimeSessionId('session_' + 'a'.repeat(32))).toBe(false);
    expect(isRuntimeSessionId('mvs_')).toBe(false);
    expect(isRuntimeSessionId('')).toBe(false);
  });
});
