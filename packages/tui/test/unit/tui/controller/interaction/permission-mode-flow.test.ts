import { describe, expect, it, vi } from 'vitest';

import { TuiPermissionModeFlow } from '../../../../../src/tui/controller/interaction/permission-mode-flow.js';
import type { TuiPermissionMode } from '../../../../../src/application/permission-mode.js';

function createFlow(initialMode: TuiPermissionMode | undefined = 'default') {
  let liveMode = initialMode;
  const getPermissionMode = vi.fn(async (): Promise<TuiPermissionMode | undefined> => liveMode);
  const setPermissionMode = vi.fn(async (mode: TuiPermissionMode) => {
    liveMode = mode;
    return mode;
  });
  const append = vi.fn();
  const setHint = vi.fn();
  const onChanged = vi.fn();
  const flow = new TuiPermissionModeFlow({
    runtime: { getPermissionMode, setPermissionMode } as never,
    append,
    setHint,
    onChanged,
  });
  return {
    flow,
    append,
    setHint,
    onChanged,
    getPermissionMode,
    setPermissionMode,
    // Simulates an out-of-band config.yaml edit (e.g. from Desktop).
    editConfig: (mode: TuiPermissionMode | undefined) => {
      liveMode = mode;
    },
  };
}

function lastAppendText(append: ReturnType<typeof vi.fn>): string {
  expect(append).toHaveBeenCalled();
  return append.mock.calls[append.mock.calls.length - 1][0] as string;
}

describe('TuiPermissionModeFlow', () => {
  it('showStatus reports the live mode after an out-of-band config change', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig('auto');

    await h.flow.showStatus();

    expect(lastAppendText(h.append)).toBe('Permission mode: Auto.');
    expect(h.flow.snapshot().mode).toBe('auto');
  });

  it('showStatus reports Desktop management when the live mode disappears', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig(undefined);

    await h.flow.showStatus();

    expect(lastAppendText(h.append)).toBe('Permission mode is managed by Desktop.');
    expect(h.flow.snapshot().mode).toBeUndefined();
  });

  it('showStatus falls back to the cached mode when the live read fails', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.getPermissionMode.mockRejectedValue(new Error('runtime unavailable'));

    await h.flow.showStatus();

    expect(lastAppendText(h.append)).toBe('Permission mode: Ask.');
  });

  it('showStatus reports a failed read honestly when no mode is cached', async () => {
    const h = createFlow('default');
    h.getPermissionMode.mockRejectedValue(new Error('runtime unavailable'));

    await h.flow.showStatus();

    expect(h.append).toHaveBeenCalledWith(expect.stringContaining('could not be read'), 'warning');
    expect(lastAppendText(h.append)).not.toBe('Permission mode is managed by Desktop.');
  });

  it('showStatus stays silent once the flow is stopped', async () => {
    const h = createFlow('default');
    let resolveRead: (mode: TuiPermissionMode | undefined) => void = () => undefined;
    h.getPermissionMode.mockImplementationOnce(
      () =>
        new Promise<TuiPermissionMode | undefined>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const status = h.flow.showStatus();
    h.flow.stop();
    resolveRead('auto');
    await status;

    expect(h.append).not.toHaveBeenCalled();
  });

  it('set re-applies the requested mode when the cache is stale', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig('auto');

    await h.flow.set('default');

    expect(h.setPermissionMode).toHaveBeenCalledWith('default');
    expect(h.flow.snapshot().mode).toBe('default');
  });

  it('set stays a no-op when the live mode confirms the cache', async () => {
    const h = createFlow('default');
    await h.flow.refresh();

    await h.flow.set('default');

    expect(h.setPermissionMode).not.toHaveBeenCalled();
    expect(h.setHint).toHaveBeenCalledWith('Permission mode · Ask');
  });

  it('set re-applies the mode when the confirming live read fails', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.getPermissionMode.mockRejectedValue(new Error('runtime unavailable'));

    await h.flow.set('default');

    expect(h.setPermissionMode).toHaveBeenCalledWith('default');
    expect(h.flow.snapshot().mode).toBe('default');
  });

  it('set reports Desktop management when the live mode disappeared', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig(undefined);

    await h.flow.set('default');

    expect(h.setPermissionMode).not.toHaveBeenCalled();
    expect(h.setHint).toHaveBeenCalledWith('Permission mode is managed by Desktop');
  });

  it('cycle targets the next live mode, not the next cached mode', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig('auto');

    await h.flow.cycle();

    expect(h.setPermissionMode).toHaveBeenCalledWith('bypassPermissions');
    expect(h.flow.snapshot().mode).toBe('bypassPermissions');
  });

  it('cycle reports Desktop management when the live mode disappeared', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    h.editConfig(undefined);

    await h.flow.cycle();

    expect(h.setPermissionMode).not.toHaveBeenCalled();
    expect(h.setHint).toHaveBeenCalledWith('Permission mode is managed by Desktop');
  });

  it('a stale refresh does not overwrite a newer mutation', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    let resolveRead: (mode: TuiPermissionMode | undefined) => void = () => undefined;
    h.getPermissionMode.mockImplementationOnce(
      () =>
        new Promise<TuiPermissionMode | undefined>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const refresh = h.flow.refresh();
    await h.flow.set('auto');
    resolveRead('default');
    await refresh;

    expect(h.flow.snapshot().mode).toBe('auto');
  });

  it('a status read does not overwrite an in-flight mutation', async () => {
    const h = createFlow('default');
    await h.flow.refresh();
    let resolveWrite: (mode: TuiPermissionMode) => void = () => undefined;
    h.setPermissionMode.mockImplementationOnce(
      (mode: TuiPermissionMode) =>
        new Promise<TuiPermissionMode>((resolve) => {
          resolveWrite = () => resolve(mode);
        }),
    );
    const mutation = h.flow.set('auto');
    await h.flow.showStatus();
    resolveWrite('auto');
    await mutation;

    expect(h.flow.snapshot().mode).toBe('auto');
  });
});
