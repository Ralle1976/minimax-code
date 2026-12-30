/**
 * The doctor snapshot reports a config.yaml that enables memory on a runtime that keeps it
 * off, instead of silently ignoring the setting.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRuntimeDoctorSnapshot } from '../../src/api/host-support.js';
import type { LocalRuntimeConfig } from '../../src/config/types.js';

const dataDirs: string[] = [];

function snapshotFor(configYaml: string, runtimeOwnerKind: string, cliEmbedded = true) {
  const dataDir = mkdtempSync(join(tmpdir(), 'doctor-memory-gate-'));
  dataDirs.push(dataDir);
  writeFileSync(join(dataDir, 'config.yaml'), configYaml, 'utf-8');
  return buildRuntimeDoctorSnapshot({
    config: { dataDir } as LocalRuntimeConfig,
    runtimeMode: 'clean',
    runtimeOwnerKind,
    runtimeOwnerId: 'owner-1',
    capabilities: { cliEmbedded },
    surfaces: {},
  });
}

afterEach(() => {
  for (const dataDir of dataDirs.splice(0)) rmSync(dataDir, { recursive: true, force: true });
});

describe('runtime doctor memory gate', () => {
  it.each(['tui', 'cli'])('reports memory as unavailable on the %s owner', (ownerKind) => {
    const snapshot = snapshotFor('memory:\n  enabled: true\n', ownerKind);

    expect(snapshot.memory).toEqual({
      configured: true,
      available: false,
      notice: expect.stringContaining('memory.enabled is true in config.yaml'),
    });
  });

  it('stays silent when config.yaml leaves memory off', () => {
    expect(snapshotFor('memory:\n  enabled: false\n', 'tui').memory).toBeUndefined();
  });

  it('stays silent when config.yaml never mentions memory', () => {
    expect(snapshotFor('defaultModel: minimax/MiniMax-M3\n', 'tui').memory).toBeUndefined();
  });

  it('stays silent on an owner that runs memory', () => {
    expect(snapshotFor('memory:\n  enabled: true\n', 'electron').memory).toBeUndefined();
  });

  it('stays silent on a command-line owner that is not embedded', () => {
    const snapshot = snapshotFor('memory:\n  enabled: true\n', 'tui', false);

    expect(snapshot.memory).toBeUndefined();
  });

  it('leaves the config verdict untouched', () => {
    const gated = snapshotFor('memory:\n  enabled: true\n', 'tui');
    const off = snapshotFor('memory:\n  enabled: false\n', 'tui');

    expect(gated.status).toBe(off.status);
    expect(gated.warnings).toEqual(off.warnings);
  });
});
