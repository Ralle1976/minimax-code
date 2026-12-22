import { describe, expect, it, vi } from 'vitest';

import { toolOutputBudgetExtension } from '../../src/tool-output-budget.js';

type AfterToolCall = (
  toolContext: unknown,
  signal: undefined,
  turnCtx: unknown,
) => Promise<unknown>;

const MAX_INLINE_BYTES = 64 * 1_024;
const OVERSIZED_TEXT = 'x'.repeat(100 * 1_024);

const TURN_CTX = {
  sessionId: 'sess_1',
  turnId: 'turn_1',
  agentName: 'mavis',
  workspaceDir: '/workspace',
};

/** A PTC turn's visible catalog: run_code plus the direct tools, never its children. */
const PTC_VISIBLE_TOOLS = [{ name: 'run_code' }, { name: 'skill' }];
const NATIVE_VISIBLE_TOOLS = [{ name: 'read' }, { name: 'skill' }];

function install(childToolNames?: readonly string[]) {
  const writeArtifact = vi.fn(async () => ({ reference: 'artifact://tool-output/1' }));
  const extension = toolOutputBudgetExtension({
    maxInlineBytes: MAX_INLINE_BYTES,
    writeArtifact,
    ...(childToolNames ? { readChildToolNames: () => childToolNames } : {}),
  });
  const handlers = new Map<string, (...args: never[]) => unknown>();
  extension.init({
    on: (event: string, handler: (...args: never[]) => unknown) => handlers.set(event, handler),
  } as never);
  return {
    writeArtifact,
    afterToolCall: handlers.get('after_tool_call') as unknown as AfterToolCall,
  };
}

function toolContext(overrides: {
  readonly toolName?: string;
  readonly visibleTools?: readonly { readonly name: string }[];
  readonly parentToolCallId?: string;
} = {}) {
  return {
    toolCall: { id: 'call_1', name: overrides.toolName ?? 'skill' },
    args: { name: 'deep-research' },
    result: { content: [{ type: 'text', text: OVERSIZED_TEXT }], details: undefined },
    isError: false,
    context: { tools: [...(overrides.visibleTools ?? NATIVE_VISIBLE_TOOLS)] },
    ...(overrides.parentToolCallId ? { parentToolCallId: overrides.parentToolCallId } : {}),
  };
}

async function externalize(
  installed: ReturnType<typeof install>,
  context: ReturnType<typeof toolContext>,
): Promise<unknown> {
  return installed.afterToolCall(context, undefined, TURN_CTX);
}

describe('toolOutputBudgetExtension artifact eligibility', () => {
  it('externalizes an oversized result when read is in the visible catalog', async () => {
    const installed = install();

    const result = await externalize(installed, toolContext({ visibleTools: NATIVE_VISIBLE_TOOLS }));

    expect(installed.writeArtifact).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      details: { tool_output_budget: { externalized: true, fallback: false } },
    });
  });

  it.each(['skill', 'task', 'advisor'])(
    'externalizes an oversized %s result on a PTC turn whose run_code lists read',
    async (toolName) => {
      const installed = install(['bash', 'read']);

      const result = await externalize(
        installed,
        toolContext({ toolName, visibleTools: PTC_VISIBLE_TOOLS }),
      );

      expect(installed.writeArtifact).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        details: { tool_output_budget: { externalized: true, fallback: false } },
      });
    },
  );

  it('leaves the result whole when read is in neither the visible catalog nor run_code', async () => {
    const installed = install(['bash']);

    const result = await externalize(installed, toolContext({ visibleTools: PTC_VISIBLE_TOOLS }));

    expect(installed.writeArtifact).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it('leaves the result whole for a host that reports no run_code children', async () => {
    const installed = install();

    const result = await externalize(installed, toolContext({ visibleTools: PTC_VISIBLE_TOOLS }));

    expect(installed.writeArtifact).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it('leaves a PTC child result whole even when read is reachable', async () => {
    const installed = install(['read']);

    const result = await externalize(
      installed,
      toolContext({ toolName: 'read', parentToolCallId: 'call_parent' }),
    );

    expect(installed.writeArtifact).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });
});
