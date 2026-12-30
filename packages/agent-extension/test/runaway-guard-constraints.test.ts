import { describe, expect, it, vi } from 'vitest';
import { createAgentRuntime, type TurnAssemblyCtx } from '@mavis/agent-runtime';
import { baseCtx } from '@mavis/agent-runtime/testing';
import {
  createProductionRunawayGuardToolPolicies,
  runawayGuardExtension,
  runawayGuardShadowExtension,
} from '../src/index.js';

function bashStepEvent(index: number, command: string, steer: ReturnType<typeof vi.fn>) {
  const toolCallId = `call-${index}`;
  return {
    agent: { steer },
    signal: new AbortController().signal,
    message: {
      role: 'assistant' as const,
      content: [
        {
          type: 'toolCall' as const,
          id: toolCallId,
          name: 'bash',
          arguments: { command },
        },
      ],
      api: 'openai-completions',
      provider: 'test',
      model: 'test',
      stopReason: 'toolUse' as const,
      timestamp: index,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
    toolResults: [
      {
        role: 'toolResult' as const,
        toolCallId,
        toolName: 'bash',
        content: [{ type: 'text' as const, text: `out-${index}` }],
        isError: false,
        timestamp: index,
      },
    ],
    blockedToolCalls: [],
  };
}

async function runSteps(
  ctx: TurnAssemblyCtx,
  commands: readonly string[],
  options: {
    readonly shadow?: boolean;
    readonly enabled?: boolean;
    readonly shouldRemind?: boolean;
    readonly nowMs?: () => number;
    readonly advanceAfterStep?: (stepIndex: number) => void;
  } = {},
) {
  const steer = vi.fn();
  const ext = options.shadow
    ? runawayGuardShadowExtension({
        toolPolicies: createProductionRunawayGuardToolPolicies(),
        isEnabled: () => options.enabled ?? true,
      })
    : runawayGuardExtension({
        toolPolicies: createProductionRunawayGuardToolPolicies(),
        isEnabled: () => options.enabled ?? true,
        shouldRemind: () => options.shouldRemind ?? true,
        ...(options.nowMs ? { nowMs: options.nowMs } : {}),
      });
  const runtime = await createAgentRuntime({ base: [ext] });
  const assembly = await runtime.assembleTurn(ctx);
  for (const handler of assembly.turnStartHandlers) {
    await handler(
      {
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        agentName: ctx.agentName,
        workspaceDir: ctx.workspaceDir,
        history: ctx.history,
        userInput: ctx.userInput,
      },
      ctx,
    );
  }
  for (const [idx, command] of commands.entries()) {
    options.advanceAfterStep?.(idx);
    for (const hook of assembly.hooks.onStepEndHook ?? []) {
      await hook(bashStepEvent(idx + 1, command, steer) as never);
    }
  }
  for (const handler of assembly.turnEndHandlers) {
    await handler(
      {
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
        agentName: ctx.agentName,
        workspaceDir: ctx.workspaceDir,
      },
      ctx,
    );
  }
  return steer;
}

describe('runawayGuardExtension turn constraints (#719)', () => {
  it('steers on repeated headless Chromium launches when prompt forbids a browser test loop', async () => {
    const ctx = baseCtx({
      userInput: {
        text: 'Do NOT start a long headless-browser / CDP / Chromium self-test loop. Finish within 12 minutes.',
      },
    });
    const steer = await runSteps(ctx, [
      'chromium --headless --remote-debugging-port=9222 http://localhost:3000',
      'chromium --headless --remote-debugging-port=9223 http://localhost:3000',
    ]);
    expect(steer).toHaveBeenCalledTimes(1);
    expect(steer.mock.calls[0]?.[0]?.content).toContain('<system-reminder>');
    expect(steer.mock.calls[0]?.[0]?.content).toContain('browser/Chromium/CDP');
  });

  it('stays silent on a normal single run, in shadow mode, or when disabled/suppressed', async () => {
    const ctx = baseCtx({
      userInput: {
        text: 'Do NOT start a long headless-browser / CDP / Chromium self-test loop.',
      },
    });
    const singleRun = await runSteps(ctx, [
      'chromium --headless --dump-dom http://localhost:3000',
      'pnpm test',
    ]);
    expect(singleRun).not.toHaveBeenCalled();

    const shadowRun = await runSteps(
      ctx,
      [
        'chromium --headless --port=1',
        'chromium --headless --port=2',
        'chromium --headless --port=3',
      ],
      { shadow: true },
    );
    expect(shadowRun).not.toHaveBeenCalled();

    const suppressedRun = await runSteps(
      ctx,
      ['chromium --headless --port=1', 'chromium --headless --port=2'],
      { shouldRemind: false },
    );
    expect(suppressedRun).not.toHaveBeenCalled();

    const disabledRun = await runSteps(
      ctx,
      ['chromium --headless --port=1', 'chromium --headless --port=2'],
      { enabled: false },
    );
    expect(disabledRun).not.toHaveBeenCalled();
  });

  it('steers once when elapsed turn time reaches the prompt wall-clock budget warning threshold', async () => {
    let now = 50_000;
    const ctx = baseCtx({
      userInput: { text: 'Implement fix and finish within 12 minutes.' },
    });
    const steer = await runSteps(ctx, ['pnpm test:a', 'pnpm test:b', 'pnpm test:c'], {
      nowMs: () => now,
      advanceAfterStep: (stepIndex) => {
        if (stepIndex === 1) now += 10 * 60_000;
      },
    });
    expect(steer).toHaveBeenCalledTimes(1);
    expect(steer.mock.calls[0]?.[0]?.content).toContain('Turn time budget warning');
    expect(steer.mock.calls[0]?.[0]?.content).toContain('12 minutes wall-clock budget');
  });
});
