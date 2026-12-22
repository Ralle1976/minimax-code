import { describe, expect, it } from 'vitest';
import {
  createTurnConstraintGuard,
  isBrowserLaunchCommand,
  parseTurnConstraints,
  type RunawayGuardReplayStep,
  type RunawayGuardRunIdentity,
} from '../src/index.js';

const ctx: RunawayGuardRunIdentity = {
  sessionId: 'session-constraint',
  turnId: 'turn-constraint',
  agentName: 'mavis',
};

function bashStep(
  index: number,
  command: string,
  options: { readonly blocked?: boolean } = {},
): RunawayGuardReplayStep {
  const toolCallId = `call-${index}`;
  return {
    message: {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: toolCallId,
          name: 'bash',
          arguments: { command },
        },
      ],
      api: 'openai-completions',
      provider: 'test',
      model: 'test',
      stopReason: 'toolUse',
      timestamp: index,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    } as never,
    toolResults: [
      {
        role: 'toolResult',
        toolCallId,
        toolName: 'bash',
        content: [{ type: 'text', text: `ok-${index}` }],
        isError: false,
        timestamp: index,
      },
    ] as never,
    ...(options.blocked
      ? { blockedToolCalls: [{ toolCallId, blockedBy: 'permission' as const }] }
      : {}),
  };
}

function editStep(index: number): RunawayGuardReplayStep {
  const toolCallId = `edit-${index}`;
  return {
    message: {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: toolCallId,
          name: 'edit',
          arguments: { path: 'src/app.ts', attempt: index },
        },
      ],
      api: 'openai-completions',
      provider: 'test',
      model: 'test',
      stopReason: 'toolUse',
      timestamp: index,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    } as never,
    toolResults: [
      {
        role: 'toolResult',
        toolCallId,
        toolName: 'edit',
        content: [{ type: 'text', text: 'edited' }],
        isError: false,
        timestamp: index,
      },
    ] as never,
  };
}

describe('parseTurnConstraints', () => {
  it('detects explicit browser self-test loop prohibitions and wall-clock budgets', () => {
    expect(
      parseTurnConstraints(
        'Fix the UI bug. Do NOT start a long headless-browser / CDP / Chromium self-test loop. Finish within 12 minutes.',
      ),
    ).toEqual({
      forbidBrowserLoop: true,
      timeBudgetMs: 12 * 60_000,
    });

    expect(parseTurnConstraints('Avoid playwright loop; budget: 1.5 hours.')).toEqual({
      forbidBrowserLoop: true,
      timeBudgetMs: 90 * 60_000,
    });
  });

  it('ignores normal prompts without prohibitions or time budgets', () => {
    expect(
      parseTurnConstraints('Please inspect src/index.ts and run chromium once if needed.'),
    ).toEqual({
      forbidBrowserLoop: false,
    });
    expect(parseTurnConstraints('The previous test failed after 12 minutes.')).toEqual({
      forbidBrowserLoop: false,
    });
  });
});

describe('isBrowserLaunchCommand', () => {
  it('matches browser/CDP/Chromium execution commands and ignores passive searches', () => {
    expect(
      isBrowserLaunchCommand(
        'chromium --headless --remote-debugging-port=9222 http://localhost:3000',
      ),
    ).toBe(true);
    expect(isBrowserLaunchCommand('npx playwright test tests/smoke.spec.ts')).toBe(true);
    expect(isBrowserLaunchCommand('node -e "require(\'puppeteer\').launch()"')).toBe(true);
    expect(isBrowserLaunchCommand('rg chromium packages/')).toBe(false);
    expect(isBrowserLaunchCommand('git grep playwright')).toBe(false);
    expect(isBrowserLaunchCommand('git commit -m "avoid chromium loop"')).toBe(false);
    expect(isBrowserLaunchCommand('pnpm test')).toBe(false);
  });
});

describe('createTurnConstraintGuard', () => {
  it('stays silent on a single Chromium run even when browser loops are forbidden', () => {
    const prompt = 'Do NOT start a long headless-browser / CDP / Chromium self-test loop.';
    const guard = createTurnConstraintGuard();
    guard.beginTurn(ctx, prompt);

    expect(
      guard.observeStep(
        ctx,
        prompt,
        bashStep(1, 'chromium --headless --dump-dom http://127.0.0.1:4000'),
      ),
    ).toBeUndefined();
    expect(guard.observeStep(ctx, prompt, editStep(2))).toBeUndefined();
    expect(guard.observeStep(ctx, prompt, bashStep(3, 'pnpm test'))).toBeUndefined();
  });

  it('triggers on the 2nd browser launch with varying args when prompt forbids browser loops', () => {
    const prompt = 'Do NOT start a long headless-browser / CDP / Chromium self-test loop.';
    const guard = createTurnConstraintGuard();
    guard.beginTurn(ctx, prompt);

    expect(
      guard.observeStep(ctx, prompt, bashStep(1, 'node verify-cdp.mjs --port=9222')),
    ).toBeUndefined();
    expect(guard.observeStep(ctx, prompt, editStep(2))).toBeUndefined();

    const reminder = guard.observeStep(
      ctx,
      prompt,
      bashStep(3, 'chromium --headless --remote-debugging-port=9223 http://127.0.0.1:3001'),
    );
    expect(reminder?.kind).toBe('browser_launch_loop');
    expect(reminder?.content).toContain('<system-reminder>');
    expect(reminder?.content).toContain("violating the user's explicit instruction");

    // Does not spam on step 4, but escalates once if launches continue to 5.
    expect(
      guard.observeStep(ctx, prompt, bashStep(4, 'npx playwright test --grep a')),
    ).toBeUndefined();
    expect(
      guard.observeStep(ctx, prompt, bashStep(5, 'npx playwright test --grep b')),
    ).toBeUndefined();
    const escalation = guard.observeStep(ctx, prompt, bashStep(6, 'npx playwright test --grep c'));
    expect(escalation?.kind).toBe('browser_launch_loop');
    expect(
      guard.observeStep(ctx, prompt, bashStep(7, 'npx playwright test --grep d')),
    ).toBeUndefined();
  });

  it('triggers at 3 launches in general turns and ignores permission-blocked or passive commands', () => {
    const prompt = 'Check the web build.';
    const guard = createTurnConstraintGuard();
    guard.beginTurn(ctx, prompt);

    expect(guard.observeStep(ctx, prompt, bashStep(1, 'rg playwright src/'))).toBeUndefined();
    expect(
      guard.observeStep(ctx, prompt, bashStep(2, 'npx playwright test', { blocked: true })),
    ).toBeUndefined();
    expect(
      guard.observeStep(ctx, prompt, bashStep(3, 'npx playwright test --shard=1/3')),
    ).toBeUndefined();
    expect(
      guard.observeStep(ctx, prompt, bashStep(4, 'npx playwright test --shard=2/3')),
    ).toBeUndefined();

    const reminder = guard.observeStep(ctx, prompt, bashStep(5, 'npx playwright test --shard=3/3'));
    expect(reminder?.kind).toBe('browser_launch_loop');
    expect(reminder?.content).toContain(
      'launched headless browser/Chromium/Playwright/CDP commands 3 times',
    );
  });

  it('counts run_code bash children when kept in PTC details', () => {
    const prompt = 'Do not run a Chromium self-test loop.';
    const guard = createTurnConstraintGuard();
    guard.beginTurn(ctx, prompt);

    const ptcStep = (index: number, command: string): RunawayGuardReplayStep => ({
      message: {
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: `ptc-${index}`,
            name: 'run_code',
            arguments: { code: `run(${index})` },
          },
        ],
        api: 'openai-completions',
        provider: 'test',
        model: 'test',
        stopReason: 'toolUse',
        timestamp: index,
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      } as never,
      toolResults: [
        {
          role: 'toolResult',
          toolCallId: `ptc-${index}`,
          toolName: 'run_code',
          content: [{ type: 'text', text: 'ok' }],
          isError: false,
          details: {
            ptc: {
              version: 1,
              child_calls: [
                {
                  child_tool_call_id: `child-${index}`,
                  parent_tool_call_id: `ptc-${index}`,
                  tool_name: 'bash',
                  input: { command },
                  status: 'completed',
                },
              ],
              retained_facts: [],
            },
          },
          timestamp: index,
        },
      ] as never,
    });

    expect(guard.observeStep(ctx, prompt, ptcStep(1, 'chromium --headless'))).toBeUndefined();
    const reminder = guard.observeStep(ctx, prompt, ptcStep(2, 'google-chrome --headless'));
    expect(reminder?.kind).toBe('browser_launch_loop');
  });

  it('emits one turn_time_budget warning once elapsed time crosses the warning threshold', () => {
    let now = 1_000_000;
    const prompt = 'Investigate and finish within 12 minutes.';
    const guard = createTurnConstraintGuard({ nowMs: () => now });
    guard.beginTurn(ctx, prompt);

    now += 4 * 60_000;
    expect(guard.observeStep(ctx, prompt, editStep(1))).toBeUndefined();

    // 9 minutes elapsed of 12 minutes (3 minutes remaining) crosses 75% threshold.
    now += 5 * 60_000;
    const reminder = guard.observeStep(ctx, prompt, editStep(2));
    expect(reminder?.kind).toBe('turn_time_budget');
    expect(reminder?.content).toContain('9 minutes elapsed of the 12 minutes wall-clock budget');
    expect(reminder?.content).toContain('3 minutes remaining');

    // Fires at most once per Turn.
    now += 2 * 60_000;
    expect(guard.observeStep(ctx, prompt, editStep(3))).toBeUndefined();

    // Cleanly resets when the Turn finishes.
    guard.finishTurn(ctx);
    expect(guard.observeStep(ctx, prompt, editStep(4))).toBeUndefined();
  });
});
