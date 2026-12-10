# Enterprise CLI blueprint — Stage 2 cross-family EGM veto

Status: Stage 2 review record for [the blueprint](ENTERPRISE_CLI_BLUEPRINT.md). **Zero-code**: this
document changes no runtime, test or release file.
Snapshot: 2026-12-10, repository revision `e05e608`.

The Stage 1 blueprint was reviewed by an independent model family through three focused slices
(headless event/exit/schema contract; ACP control plane and Windows readiness; context, memory,
concurrency and worktrees), every load-bearing claim was re-checked manually at `path:line` against
this tree, and the gate decision was calibrated by a separate one-shot model. This document records
what held, what was corrected in the blueprint, what the cross-family review found that the
blueprint missed, and which reviewer claims were examined and rejected.

## Verdict

**PASS_FOR_STAGE_3.** No load-bearing blueprint claim was falsified. Nine corrections were applied
to the blueprint (next section); two cross-family findings were rejected after source inspection;
the remaining findings are documented as blind spots with the blueprint text that now carries them.

## Verification record

The following claims were re-verified in this tree and hold as stated (or as corrected below):

| Claim | Anchor | Result |
| --- | --- | --- |
| Event envelope: `schemaVersion: 1`, `sequence`, `timestampMs`, `runId`, `sessionId`, `turnId` | `packages/tui/src/headless/events.ts:142` | Holds; `sequence` is per-process, see correction C6 |
| Exit-code taxonomy 0/1/2/3/4/6/7/70/130/141 | `packages/tui/src/headless/exit-policy.ts:4` | Holds |
| Exit 1 catches everything outside the exec path (`processRef.exitCode = 1`) | `packages/tui/src/cli/main.ts:239` | Holds; the 1-vs-70 boundary is "inside vs. outside the exec flow" |
| Ajv validation of the final answer; empty / invalid JSON / mismatch fail the run | `packages/tui/src/headless/contract.ts:71` | Holds |
| `session/requestPermission` over the ACP client connection | `packages/tui/src/acp/interactions.ts:575` | Holds |
| ACP one client per process, stdio-only | `packages/tui/src/acp/agent.ts`, `packages/tui/src/acp/stdio.ts:21` | Holds |
| ACP rejects `additionalDirectories` on `session/new`, `session/fork` and resume | `packages/tui/src/acp/agent.ts:2105` | Holds |
| Reserved `mvs_` ids: pattern, generation and validation in the runtime core | `packages/local-runtime-v2/src/service/session-system/sessions/lifecycle/record-service.ts:209` | Holds; caller-supplied reservation exists in `lifecycle-application.ts:218` (`SessionCreateOptions.sessionId`, 400 on bad format) |
| Provider catalog: exactly 35 distinct provider ids | `third_party/pi-mono/packages/ai/src/models.generated.ts` | Holds when counted as distinct `provider:` field values; the counting method is now stated in the blueprint |
| Compaction trigger formula `min(0.95·w, w−16384, w−effectiveOutput−2048)`, output reserve `min(configuredOutput, w/4)` at 95% | `packages/agent-modules/context-manager/src/provider-budget.ts:19`, `packages/agent-modules/context-manager/src/settings.ts:5` | Holds; both worked examples reproduce arithmetically |
| Retry policy: 10 retries, 5 s base, 30 s cap, 5 min window; 20 min overall request bound; 300 s first-event / 60 min stream-idle | `packages/agent-core/src/pi-turn-runner/llm-retry.ts:148`, `packages/agent-core/src/pi-turn-runner/defaults.ts:21` | Holds |
| Memory V2 defaults: 6 h idle, 64 K capture budget, 90-day retention | `packages/config/src/memory-config.ts:112`, `:137` | Holds; the retention anchor was corrected, see C7 |
| Memory V2 background composition absent from this projection | no importer of the memory-system services outside `packages/local-runtime-v2/src/service/memory-system/` and tests | Holds as `[N]` |
| Subagent concurrency default 4; `task`/`task_append` blocked on the task-child surface | `packages/config/src/subagent-config.ts:3`, `packages/harness/src/agent-host/assembly/local-turn-tool-catalog.ts:878` | Holds |
| 30-minute session lock lease, expired-lease recovery, renewal while the turn runs | `packages/local-runtime-v2/src/service/turn-system/persistence/turn.repository.ts:53`, `turn-lease-recovery.ts:122`, `turn.controller.ts` | Holds; the duration anchor was corrected, see C8 |
| Worktree run-location modes; creation via `git worktree add`; rollback deletes only the branch | `packages/local-runtime-v2/src/service/session-system/sessions/support/run-location.ts:114` | Holds; rollback scope added, see C9 |
| Windows: release targets ubuntu/macOS only; package acceptance not run; hard-kill cancellation | `scripts/lib/cli-release.mjs:30`, `docs/installation.md:23`, `packages/code-sdk/README.md:324` | Holds |
| Stop-cascade defaults (`stopSubAgent`, `stopAsyncBash` both true) | `packages/config/src/conversation-config.ts:42` | Holds |
| Hook caps: 5 s default / 10 s max timeout, 64 handlers, 64 KiB output | `packages/agent-modules/plugin-hooks/src/parser.ts:12`, `command-executor.ts:4` | Holds |

## Corrections applied to the blueprint

| ID | Severity | Correction |
| --- | --- | --- |
| C1 | Medium | The executive summary said ACP `session/new` reserves a caller-chosen id. It does not: `runtime.newSessionId()` takes no arguments (`packages/tui/src/acp/agent.ts:811`); caller-supplied reservation is a runtime-core path (`SessionCreateOptions.sessionId`) that no ACP parameter reaches. Aligned with the blueprint's own §1.4. |
| C2 | Medium | ACP goal methods (`mcode/session/goal/*`, `mcode/session/goal_update`) are advertised only when `runtime.isGoalEnabled()` is true (`packages/tui/src/acp/extensions.ts:60`); handlers registered unconditionally reject at request time when the flag is off. The blueprint now states the gate. |
| C3 | Medium | Compaction fail-open has an exception: a segment-compaction timeout aborts the turn (`packages/harness/src/agent-host/compaction/context-compaction.ts:620`). Segment-profile budgets never apply `contextManagement.compactionTriggerAt` (`provider-budget.ts:132`). Both now stated in §4.1. |
| C4 | Medium | Exit 4 is not uniformly retryable: `INTERACTION_NOT_AVAILABLE` is runtime-category with `retryable: false`, `STRUCTURED_OUTPUT_INVALID` is runtime-category with `retryable: true` despite being deterministic (`packages/tui/src/headless/contract.ts:174`). The retry matrix now reads `result.error.retryable`. |
| C5 | High | Track B1's acceptance criterion is unreachable with today's acceptance script: `scripts/verify-cli-release.mjs:14` throws on any platform outside linux/darwin, the layout assertions assume POSIX paths, and the report is written only after every assertion passes. B1 scope now includes extending the acceptance script itself. |
| C6 | Medium | §1.2 now states the real event order (`turn.completed`/`turn.failed`, then `model.replaced`, then `exec.completed`), that `sequence` is monotonic per run not per session, and that `item.started` re-emission after resume plus lazy `ensureStarted()` can collapse the startup events into the completion batch. |
| C7 | Low | `retentionDays: 90` sits at `memory-config.ts:137`, not `:112`; anchor corrected. The opt-in statement now notes the plan-dependent rollout defaults (`memory-system/rollout.ts` can flip defaults per account plan). |
| C8 | Low | The 30-minute lease duration lives in `turn.repository.ts:53` (`DEFAULT_LEASE_MS`), not in the schema/recovery files; anchor corrected and the renewal timer documented. |
| C9 | Low | Worktree creation failure deletes only the pinned branch (`run-location.ts`, `createNewWorktree` catch path); no `git worktree remove` or directory cleanup. Added to B5 acceptance. |

## Blind spots found by the cross-family review (adopted)

These were absent from Stage 1 and are now carried by the blueprint:

1. **Event-stream consumption traps** (§1.2): a consumer that stops at `turn.completed` loses the
   result carried by `exec.completed`; deduping on `(sessionId, sequence)` breaks across resume
   because `sequence` restarts; a process that dies before the first event leaves the supervisor
   without `sessionId`, so A7's capture rule needs a fallback (`--output-format json` and `text`
   emit no events at all).
2. **Exit-code consumer rules** (§1.3): 141 carries no `exec.completed` guarantee and stderr
   diagnostics are suppressed on the broken-pipe exit; 130 cannot complete on Windows (hard kill);
   the raw answer is discarded when schema validation fails, and validation runs only for
   `succeeded` outcomes; `--output-last-message` writes unvalidated text independently of the
   schema.
3. **ACP operational caps** (§3.2): 8 concurrent new/fork operations, 8 active / 64 pending
   interactions, up to 600 s prompt-admission wait for a busy session, permission mode is
   process-wide not per session, `mcode/session/steer` only joins a turn the same ACP prompt
   started, a second client connection is closed and the one-client latch never resets, and
   permission decisions fail closed — a stale or errored client answer is rewritten to deny, and a
   terminated request produces no reply at all.
4. **Pending-session reads are fabricated empty states** (§1.4): queue/goal/delegation reads on a
   reserved-but-not-materialized ACP session return empty payloads indistinguishable from "nothing
   there"; the first write materializes the session as a side effect.
5. **Windows acceptance script boundary** (B1): the script's own platform guard and POSIX layout
   assumptions are the first work item, not the release matrix entry.
6. **Memory rollout nuance** (§4.2): account-plan defaults can enable memory V2 independently of
   the manifest defaults; a fleet image must pin its own config rather than rely on "opt-in".

## Cross-family claims examined and rejected

Recorded so Stage 3 does not re-import them:

1. **"Subagent concurrency admission can double-admit under race."** Rejected: the policy is a
   `TurnAdmissionPolicy.applyInTransaction` evaluated inside the turn-admission transaction
   (`packages/local-runtime-v2/src/service/turn-system/admission-contracts.ts:55`); concurrent
   admissions serialize on the transaction, and the "reserves nothing" comment refers to the
   diagnostics-only `occupancy()` reader, not the policy.
2. **"Uncaught errors exit 70, contradicting the blueprint's exit-1 row."** Rejected: the CLI main
   catch-all sets `exitCode = 1` (`packages/tui/src/cli/main.ts:239`); 70 is reached only through
   the exec-flow error classification. The blueprint's table was right; §1.3 now states the
   boundary instead of implying it.

## Effect on the Track A / Track B cut

- **Track A** — unchanged in substance, sharpened in two places: A5's retry matrix keys on
  `result.error.retryable` (not the exit code alone), and A7 gains the no-first-event fallback
  rule. A8's supervisor channel must treat `turn.completed` as progress, not terminal.
- **Track B** — B1's scope grows: its first deliverable is the acceptance-script port itself
  (platform guard, Windows layout assertions, report-on-failure behavior), before the release
  matrix entry. B2's justification no longer claims ACP already accepts caller ids; the runtime
  reservation path is the anchor. B5's acceptance explicitly exercises the branch-only rollback
  limitation. B7 remains first in sequence; C2, C3, C4, C6 become part of its documentation-drift
  acceptance surface.

## Gate

| Item | Result |
| --- | --- |
| Falsified load-bearing claims | 0 |
| Corrections applied | 9 (C1–C9) |
| Cross-family findings rejected after source check | 2 |
| Blueprint blind spots closed | 6 areas |
| Manual verification coverage | core claims of all four axes re-checked at `path:line` |
| Calibrated independent gate (one-shot model, corrections applied) | 0.98, threshold 0.7 — PASS |
| Remaining honest limits | `[E]` competitor facts are dated 2026-12-10 and re-verify-only; memory V2 composition remains `[N]`; no live-service or Windows run was performed (declared `[N]` in the blueprint) |

**PASS_FOR_STAGE_3.** Stage 3 may plan implementation against this blueprint as corrected. No
acceptance or runtime claim is made by this document; it is a review record.
