import { describe, expect, it } from 'vitest';

import type { RuntimeTool } from '@mavis/agent-core/tools';

import { resolvedTurnCatalog } from '../../assembly/local-turn-tool-ptc/ptc-turn-catalog.js';

import { readPtcTurnChildToolNames, registerPtcTurnChildToolNames } from './catalog.js';

function tool(name: string): RuntimeTool {
  return {
    def: { name, description: `${name} tool`, schema: { type: 'object' } },
  } as unknown as RuntimeTool;
}

function catalog(tools: readonly RuntimeTool[], ptc: boolean) {
  return resolvedTurnCatalog(tools, ptc, {
    trustedNativeTools: [],
    input: { sessionId: 'sess_1' },
    coordinator: false,
    rules: undefined,
    gates: { isSaveScriptAllowedByTurn: () => false },
  });
}

describe('PTC turn child tool names', () => {
  it('reports read as a run_code child of a PTC turn that hides it from the visible catalog', () => {
    const ptc = catalog([tool('read'), tool('bash'), tool('skill')], true);

    expect(ptc.tools.map((visible) => visible.def.name)).toEqual(['run_code', 'skill']);
    registerPtcTurnChildToolNames('sess_1', ptc.tools);

    expect(readPtcTurnChildToolNames('sess_1')).toEqual(['read', 'bash']);
  });

  it('reports no children for a turn without PTC', () => {
    const native = catalog([tool('read'), tool('skill')], false);

    registerPtcTurnChildToolNames('sess_2', native.tools);

    expect(readPtcTurnChildToolNames('sess_2')).toEqual([]);
  });

  it('reports no read when the PTC turn genuinely has none', () => {
    const ptc = catalog([tool('bash'), tool('skill')], true);

    registerPtcTurnChildToolNames('sess_3', ptc.tools);

    expect(readPtcTurnChildToolNames('sess_3')).toEqual(['bash']);
  });

  it('reports no children for a session that registered no turn', () => {
    expect(readPtcTurnChildToolNames('sess_unknown')).toEqual([]);
  });
});
