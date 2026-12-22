import { readPtcExecutionDetails } from '@mavis/agent-core/tools';
import type { RunawayGuardReplayStep, RunawayGuardRunIdentity } from './contracts.js';
import { isRecord } from './fingerprint.js';
import { runKey } from './state.js';

export interface TurnConstraints {
  readonly forbidBrowserLoop: boolean;
  readonly timeBudgetMs?: number;
}

export interface TurnConstraintGuardOptions {
  readonly nowMs?: () => number;
}

export type TurnConstraintReminderKind = 'browser_launch_loop' | 'turn_time_budget';

export interface TurnConstraintReminder {
  readonly kind: TurnConstraintReminderKind;
  readonly content: string;
}

export interface TurnConstraintGuard {
  beginTurn(ctx: RunawayGuardRunIdentity, promptText: string | undefined): void;
  observeStep(
    ctx: RunawayGuardRunIdentity,
    promptText: string | undefined,
    step: Pick<RunawayGuardReplayStep, 'message' | 'toolResults' | 'blockedToolCalls'>,
  ): TurnConstraintReminder | undefined;
  finishTurn(ctx: RunawayGuardRunIdentity): void;
}

interface TurnConstraintState {
  readonly startedAtMs: number;
  readonly constraints: TurnConstraints;
  browserLaunches: number;
  nextBrowserWarnAt: number;
  browserWarnCount: number;
  timeBudgetWarned: boolean;
}

const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(['bash', 'sh', 'shell', 'zsh']);
const SHELL_COMMAND_KEYS = ['command', 'cmd', 'script', 'input', '_raw'] as const;

const MIN_BUDGET_MS = 30_000;
const MAX_BUDGET_MS = 24 * 60 * 60 * 1_000;
const MAX_PROMPT_SCAN_SLICE = 8_192;
const MAX_BROWSER_WARNS_PER_TURN = 2;
const BROWSER_WARN_ESCALATION_STEP = 3;
const TIME_BUDGET_FINAL_WINDOW_MS = 3 * 60_000;

// Bounded character class prevents backtracking on huge prompts.
const FORBID_BROWSER_LOOP_PATTERN =
  /\b(?:do\s+not|don't|never|avoid|skip|without|forbid(?:den)?|prohibit(?:ed)?|must\s+not|should\s+not|no)\b[^\n.!?;]{0,60}\b(?:headless[- ]?browser|chromium|chrome|playwright|puppeteer|cdp|browser[- ]+(?:self[- ]?test|test(?:ing)?\s+loop|loop))\b/iu;

const TIME_BUDGET_PATTERN =
  /\b(?:finish|complete|done|wrap\s+up|stay|respond|reply|budget|deadline|limit|within|in\s+under|at\s+most)\b[^\n.!?;]{0,24}\b(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|min|m|hours?|hrs?|h)\b/iu;

const SHELL_CHAINING_PATTERN = /[;&|\r\n]/u;
const PASSIVE_SHELL_COMMAND_PATTERN =
  /^(?:rg|grep|cat|head|tail|less|more|ls|dir|find|fd|which|where|command\s+-v|type|echo|printf)\b/iu;
const PASSIVE_GIT_COMMAND_PATTERN =
  /^git\s+(?:status|diff|log|show|grep|branch|checkout|add|commit|push|pull|fetch|merge|rebase|stash|reset|rm|mv)\b/iu;
const BROWSER_LAUNCH_PATTERN =
  /(?:--headless\b|--remote-debugging-port(?:=|\s)|\b(?:chromium(?:-browser)?|google-chrome|chrome-headless-shell|playwright|puppeteer|chromedriver|msedgedriver)\b|\bcdp\b)/iu;

/**
 * Extracts explicit browser-loop prohibitions and wall-clock time budgets from
 * the user prompt. Scans only bounded head/tail slices for O(1) cost.
 */
export function parseTurnConstraints(promptText: string | undefined): TurnConstraints {
  if (!promptText) return { forbidBrowserLoop: false };
  const text =
    promptText.length <= MAX_PROMPT_SCAN_SLICE * 2
      ? promptText
      : `${promptText.slice(0, MAX_PROMPT_SCAN_SLICE)}\n${promptText.slice(-MAX_PROMPT_SCAN_SLICE)}`;
  const forbidBrowserLoop = FORBID_BROWSER_LOOP_PATTERN.test(text);
  const timeBudgetMs = parseTimeBudgetMs(text);
  return timeBudgetMs === undefined ? { forbidBrowserLoop } : { forbidBrowserLoop, timeBudgetMs };
}

/** True when a shell command appears to launch or drive Chromium/Playwright/Puppeteer/CDP. */
export function isBrowserLaunchCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  const bounded =
    trimmed.length > MAX_PROMPT_SCAN_SLICE ? trimmed.slice(0, MAX_PROMPT_SCAN_SLICE) : trimmed;
  if (
    !SHELL_CHAINING_PATTERN.test(bounded) &&
    (PASSIVE_SHELL_COMMAND_PATTERN.test(bounded) || PASSIVE_GIT_COMMAND_PATTERN.test(bounded))
  ) {
    return false;
  }
  return BROWSER_LAUNCH_PATTERN.test(bounded);
}

/**
 * Lightweight Turn-local guard for repeated browser/Chromium launches (with varying
 * arguments or interleaved edits) and prompt-stated wall-clock time budgets.
 */
export function createTurnConstraintGuard(
  options: TurnConstraintGuardOptions = {},
): TurnConstraintGuard {
  const nowMs = options.nowMs ?? Date.now;
  const states = new Map<string, TurnConstraintState>();

  const ensureState = (
    ctx: RunawayGuardRunIdentity,
    promptText: string | undefined,
  ): TurnConstraintState => {
    const key = runKey(ctx);
    const existing = states.get(key);
    if (existing) return existing;
    const constraints = parseTurnConstraints(promptText);
    const threshold = constraints.forbidBrowserLoop ? 2 : 3;
    const created: TurnConstraintState = {
      startedAtMs: nowMs(),
      constraints,
      browserLaunches: 0,
      nextBrowserWarnAt: threshold,
      browserWarnCount: 0,
      timeBudgetWarned: false,
    };
    states.set(key, created);
    return created;
  };

  return {
    beginTurn(ctx, promptText) {
      ensureState(ctx, promptText);
    },
    observeStep(ctx, promptText, step) {
      const state = ensureState(ctx, promptText);
      const launches = countBrowserLaunchesInStep(step, state.constraints.forbidBrowserLoop);
      if (launches > 0) {
        state.browserLaunches += launches;
      }

      if (
        state.browserWarnCount < MAX_BROWSER_WARNS_PER_TURN &&
        state.browserLaunches >= state.nextBrowserWarnAt
      ) {
        state.browserWarnCount += 1;
        state.nextBrowserWarnAt = state.browserLaunches + BROWSER_WARN_ESCALATION_STEP;
        return {
          kind: 'browser_launch_loop',
          content: buildBrowserLoopReminder(
            state.browserLaunches,
            state.constraints.forbidBrowserLoop,
          ),
        };
      }

      const budgetMs = state.constraints.timeBudgetMs;
      if (budgetMs !== undefined && !state.timeBudgetWarned) {
        const elapsedMs = Math.max(0, nowMs() - state.startedAtMs);
        const warnAtMs = Math.max(budgetMs * 0.75, budgetMs - TIME_BUDGET_FINAL_WINDOW_MS);
        if (elapsedMs >= warnAtMs) {
          state.timeBudgetWarned = true;
          return {
            kind: 'turn_time_budget',
            content: buildTimeBudgetReminder(elapsedMs, budgetMs),
          };
        }
      }

      return undefined;
    },
    finishTurn(ctx) {
      states.delete(runKey(ctx));
    },
  };
}

function parseTimeBudgetMs(text: string): number | undefined {
  const match = TIME_BUDGET_PATTERN.exec(text);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0 || !unit) return undefined;
  const multiplier = unit.startsWith('h') ? 3_600_000 : unit.startsWith('m') ? 60_000 : 1_000;
  const ms = Math.round(amount * multiplier);
  return ms >= MIN_BUDGET_MS && ms <= MAX_BUDGET_MS ? ms : undefined;
}

function countBrowserLaunchesInStep(
  step: Pick<RunawayGuardReplayStep, 'message' | 'toolResults' | 'blockedToolCalls'>,
  forbidBrowserLoop: boolean,
): number {
  if (step.message.role !== 'assistant') return 0;
  const excludedCallIds = new Set(
    (step.blockedToolCalls ?? [])
      .filter((call) => call.blockedBy === 'permission')
      .map((call) => call.toolCallId),
  );
  const resultsByCallId = new Map(step.toolResults.map((result) => [result.toolCallId, result]));
  let count = 0;
  let countedBuiltinBrowserStep = false;

  for (const block of step.message.content) {
    if (block.type !== 'toolCall' || excludedCallIds.has(block.id)) continue;
    if (SHELL_TOOL_NAMES.has(block.name)) {
      const command = readCommandString(block.arguments);
      if (command && isBrowserLaunchCommand(command)) count += 1;
      continue;
    }
    if (forbidBrowserLoop && block.name.startsWith('browser_') && !countedBuiltinBrowserStep) {
      countedBuiltinBrowserStep = true;
      count += 1;
      continue;
    }
    if (block.name === 'run_code') {
      const result = resultsByCallId.get(block.id);
      if (result?.toolName === 'run_code') {
        count += countPtcBrowserChildren(block.id, result.details, forbidBrowserLoop);
      }
    }
  }
  return count;
}

function countPtcBrowserChildren(
  parentToolCallId: string,
  details: unknown,
  forbidBrowserLoop: boolean,
): number {
  const ptc = readPtcExecutionDetails({
    role: 'toolResult',
    toolName: 'run_code',
    details,
  });
  if (!ptc) return 0;
  let count = 0;
  let countedBuiltinBrowserStep = false;
  for (const child of ptc.child_calls) {
    if (child.parent_tool_call_id !== parentToolCallId) continue;
    if (SHELL_TOOL_NAMES.has(child.tool_name)) {
      const command = readCommandString(child.input);
      if (command && isBrowserLaunchCommand(command)) count += 1;
    } else if (
      forbidBrowserLoop &&
      child.tool_name.startsWith('browser_') &&
      !countedBuiltinBrowserStep
    ) {
      countedBuiltinBrowserStep = true;
      count += 1;
    }
  }
  return count;
}

function readCommandString(argumentsValue: unknown): string | undefined {
  if (!isRecord(argumentsValue)) return undefined;
  for (const key of SHELL_COMMAND_KEYS) {
    const candidate = argumentsValue[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate;
    }
  }
  return undefined;
}

function buildBrowserLoopReminder(count: number, forbidden: boolean): string {
  const detail = forbidden
    ? `You have launched browser/Chromium/CDP processes ${count} times in this Turn, violating the user's explicit instruction not to start a browser self-test loop. Stop launching browser/Chromium processes immediately, use targeted static checks or unit tests instead, and summarize your verified findings or blocker.`
    : `You have launched headless browser/Chromium/Playwright/CDP commands ${count} times in this Turn. Stop repeating browser launch loops; inspect existing results, switch to targeted unit or static verification if possible, or report the blocker.`;
  return `<system-reminder>
[runaway guard] ${detail}
This reminder applies only to the current Turn. Do not save or generalize it into Memory, Skills, or other persistent instructions.
</system-reminder>`;
}

function buildTimeBudgetReminder(elapsedMs: number, budgetMs: number): string {
  const remainingMs = Math.max(0, budgetMs - elapsedMs);
  return `<system-reminder>
[runaway guard] Turn time budget warning: ${formatDuration(elapsedMs)} elapsed of the ${formatDuration(budgetMs)} wall-clock budget stated in the prompt (${formatDuration(remainingMs)} remaining). Do not start new browser or multi-step test loops; finish verification and deliver your final response now.
This reminder applies only to the current Turn. Do not save or generalize it into Memory, Skills, or other persistent instructions.
</system-reminder>`;
}

function formatDuration(ms: number): string {
  if (ms >= 60_000) {
    const mins = Math.round(ms / 60_000);
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  const secs = Math.max(1, Math.round(ms / 1_000));
  return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
}
