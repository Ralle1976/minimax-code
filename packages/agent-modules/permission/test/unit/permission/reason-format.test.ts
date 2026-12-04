import { describe, expect, it } from 'vitest';

import { formatDecisionReason } from '../../../src/reason-format.js';
import type { DecisionReason } from '../../../src/types.js';

function subcommandReason(
  behavior: 'allow' | 'ask' | 'deny',
  description: string,
): DecisionReason {
  return {
    type: 'subcommandResults',
    reasons: new Map([
      [
        'node --test',
        { behavior, reason: { type: 'safetyCheck', description } },
      ],
    ]),
  };
}

describe('bash subcommand decision reason', () => {
  it('names the action once instead of repeating it in the detail', () => {
    const rendered = formatDecisionReason(
      subcommandReason('ask', 'No matching permission rule for command: node --test'),
      'ask',
      'en',
    );
    expect(rendered).toBe(
      'Needs confirmation: bash subcommand decision for "node --test". No matching permission rule for command: node --test',
    );
    expect(rendered.match(/Needs confirmation/g)).toHaveLength(1);
  });

  it('keeps the action label in front of a blocked subcommand', () => {
    const rendered = formatDecisionReason(
      subcommandReason('deny', 'The command deletes outside the workspace.'),
      'deny',
      'en',
    );
    expect(rendered).toBe(
      'Blocked: bash subcommand decision for "node --test". The command deletes outside the workspace.',
    );
  });

  it('keeps the Chinese summary free of a repeated label', () => {
    const rendered = formatDecisionReason(
      subcommandReason('ask', '没有匹配的权限规则。'),
      'ask',
      'zh',
    );
    expect(rendered).toBe('需要确认：bash 子命令 "node --test" 的判定。没有匹配的权限规则。');
  });
});
