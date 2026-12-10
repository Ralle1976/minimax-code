# Enterprise CLI benchmark blueprint

Status: Stage 1 blueprint, reviewed and corrected at Stage 2 — see
[the EGM veto record](ENTERPRISE_CLI_EGM_VETO.md) for what was verified, corrected (C1–C9) and
rejected. Verdict: PASS_FOR_STAGE_3. **Zero-code**: this document proposes work, it does not
perform it.
Snapshot: 2026-12-10, repository revision `40d3c79`; Stage 2 review at revision `e05e608`.

This blueprint compares MiniMax Code (`mcode`) against Claude Code, OpenAI Codex CLI and Gemini
CLI on the four capabilities that decide whether an agent CLI can be operated by another program
rather than a human. It has two audiences and therefore two workpackage tracks:

- **Track A — usable inside our fleet today**, with no change to the published product.
- **Track B — small, reviewable upstream pull requests**, proposed only after a pre-publish Go.

Nothing here is a roadmap commitment, a benchmark of model quality, or an acceptance record. See
[What this document does not measure](#what-this-document-does-not-measure).

## Document control

| Item | Value |
| --- | --- |
| Scope | CLI automation surface, connectivity, multi-agent handling, context and memory |
| Product under test | MiniMax Code 0.8.5 (`package.json`, `packages/tui/package.json`) |
| Repository baseline | `40d3c79`, branch `fleet/job-mxhw7ofo-4bee1d` |
| Competitor sources | Public vendor documentation, accessed 2026-12-10 (Appendix B) |
| Change class | Documentation only; no runtime, test or release file is modified |
| Publication | Written for this repository's publication boundary; no internal hosts, service names or credentials |

### Evidence classes

Every non-obvious claim carries one of these markers. A claim without a marker is an inference and
must be read as one.

| Class | Meaning |
| --- | --- |
| `[V]` | Verified in this tree: `path:line` or a repository document |
| `[T]` | Covered by a declared test in `test/vitest-suites.json` |
| `[E]` | External vendor documentation, accessed on the date above |
| `[J]` | Judgment: a scoring or prioritization decision, not a fact |
| `[N]` | Not run, not available, or deliberately out of scope |

`[E]` claims describe another product's public documentation. They are not an independent
verification of that product's behavior, and vendor documentation changes without notice. Re-check
before quoting them in an upstream issue or a customer-facing document.

### Version anchors

The repository currently disagrees with itself about its version. This matters for every
downstream claim, so it is recorded first.

| Artifact | Version | Class |
| --- | --- | --- |
| Root `package.json` | 0.8.5 | `[V]` |
| `packages/tui/package.json` | 0.8.5 | `[V]` |
| `release/extraction.json` `productBaseline` | 0.4.12 | `[V]` |
| `docs/open-source-status.md` "TUI capability version" | 0.7.2 | `[V]` |
| `docs/verification.md` "current source target" | 0.7.2 | `[V]` |
| `docs/tui-capabilities.md` capability target | 0.7.2 | `[V]` |
| `packages/code-sdk` | 0.1.0 (independent versioning) | `[V]` |
| `packages/code-sdk/README.md` minimum CLI | 0.6.3 | `[V]` |

The 0.7.2 references are stale, not a second product line: three documents name a capability
target that the manifests have moved past. Workpackage B7 addresses this. Until it lands, an
external statement about "the current version" should quote the manifests, not the docs.

## Executive summary

`mcode` is not a weaker copy of the three reference CLIs. It has one contract that none of them
publishes as clearly, a second programmatic surface that is wider than its own SDK suggests, and
one operational gap that none of them has.

**Where `mcode` leads**

1. **A versioned automation envelope with typed exit codes.** `mcode exec` emits JSONL events with
   `schemaVersion: 1`, a per-run monotonic `sequence`, `runId`, `sessionId` and `turnId` on every
   event, and a terminal `exec.completed` carrying the full result. `[V]`
   `packages/tui/src/headless/events.ts:142`. The exit-code taxonomy (`2` invocation, `3` config,
   `4` runtime, `6` timeout, `7` limit, `70` internal, `130` cancel, `141` broken pipe) is defined
   in one policy module and mapped in both SDKs. `[V]` `packages/tui/src/headless/exit-policy.ts:4`
   None of the three competitors publishes a comparable table. `[E]`
2. **Structured output is already implemented**, not aspirational: `--output-schema` compiles a
   JSON Schema with Ajv and validates the final answer; a mismatch fails the run instead of
   returning prose. `[V]` `packages/tui/src/headless/contract.ts:71`. Claude Code has `--json-schema`
   and Codex has `--output-schema`; `mcode` is at parity here. `[E1]` `[E2]`
3. **A rich ACP control plane.** `mcode acp` is a JSON-RPC server over stdio that exposes session
   fork, resume, list, close, model and permission changes, plus `mcode/session/steer`,
   queue, goal and delegation methods (goal methods advertised only while the goal feature flag is
   on), and standard `session/requestPermission` interactions.
   `[V]` `packages/tui/src/acp/extensions.ts:28`, `packages/tui/src/acp/interactions.ts:575`.
   Gemini CLI is the only competitor with a comparable ACP surface. `[E9]`
4. **A hook surface with Claude- and Codex-compatible adapters.** The runtime emits `PreToolUse`,
   `PostToolUse`, `SubagentStart`/`SubagentStop`, `PreCompact`/`PostCompact`,
   `SessionStart`/`UserPromptSubmit`, `PermissionRequest`, `Stop` and `SessionEnd`, and translates
   registration documents written for the two larger ecosystems. `[V]` `docs/hooks.md:59`
5. **Provider neutrality as a first-class feature.** 35 provider ids ship in the catalog, BYOK
   accepts four request shapes and custom base URLs, several keys per provider rotate on auth and
   rate-limit failures, and HTTP/SOCKS5 proxies are installed process-wide. `[V]`
   `third_party/pi-mono/packages/ai/src/models.generated.ts`, `packages/tui/src/provider/contract.ts:3`
6. **Compaction is triggered by arithmetic, not a magic percentage**, and supports a dedicated
   compaction model with three modes. `[V]` `packages/agent-modules/context-manager/src/provider-budget.ts:19`,
   `packages/harness/src/agent-host/compaction/model/compaction-model-plan.ts:62`

**Where `mcode` is behind**

1. **Windows is not an accepted platform.** The release matrix targets Linux and macOS only, the
   installation guide says Windows package acceptance is not run, Windows CI is paused, and the
   SDK documents that cancellation on Windows is a hard kill. `[V]` `docs/installation.md:23`,
   `packages/code-sdk/README.md:324`. Thirteen unmerged `*-v085` branches hold the hardening work
   that would close part of this gap (Appendix A).
2. **The SDKs expose a narrow slice of the product.** Both SDKs are Phase 1 wrappers over
   `mcode exec`; they list structured output, approval callbacks, steering, interrupt-continuation
   and forking as unavailable — even though the CLI and ACP already implement all of them.
   `[V]` `packages/code-sdk/README.md:334`. The gap is exposure, not capability.
3. **The caller cannot pin a session id from the CLI.** The runtime core can reserve a
   caller-supplied `mvs_` id (validated, 400 on a bad format), and ACP `session/new` reserves one
   internally through that same path — but neither ACP parameters nor `mcode exec` expose a flag
   for it. `[V]`
   `packages/local-runtime-v2/src/service/session-system/sessions/lifecycle/record-service.ts:209`,
   `packages/local-runtime-v2/src/application/session/lifecycle-application.ts:218`,
   `packages/tui/src/acp/agent.ts:811`
4. **No worktree switch on `exec` or ACP.** Worktree creation exists and is reachable through
   `session_create` and the file service, but `exec` has no `--worktree`, both fork paths pass
   `createIsolatedWorktree: false`, and subagents share the parent's tree. `[V]`
   `packages/local-runtime-v2/src/service/session-system/sessions/support/run-location.ts:114`,
   `packages/tui/src/acp/agent.ts:931`
5. **No multi-root workspace flag.** `exec` has `--cwd` only; ACP rejects `additionalDirectories`
   outright. All three competitors accept extra directories. `[V]`
   `packages/tui/src/acp/agent.ts:2105`, `[E1]` `[E2]` `[E3]`
6. **No LSP bridge.** None of the four has native LSP, so this is parity, not a gap — but the
   absence is worth stating because "LSP support" appears in enterprise checklists. `[V]` `[N]`

The honest one-line position: **`mcode` is the most programmable CLI of the four for a Unix host
that already has an account, and the least deployable of the four on Windows.** Its own SDK is the
weakest consumer of its own capabilities. That asymmetry is the whole blueprint.

## Three programmatic surfaces

Most comparisons collapse "can a program drive it" into one question. `mcode` has three answers,
and choosing the wrong one is the most common integration mistake.

| Surface | Entry point | Strength | Ceiling |
| --- | --- | --- | --- |
| Batch | `mcode exec` + `--output-format stream-json` | Simple, versioned, typed exit codes, `--output-schema`, `--output-last-message` | One prompt per process; no mid-turn control |
| Control plane | `mcode acp` (JSON-RPC/stdio) | Steering, queue, goals, delegation, fork, resume, permission requests | One client per process; stdio only; no extra directories |
| SDK | `@minimax-ai/code-sdk`, `minimax-code-sdk` | Ergonomic threads, typed errors, resume | Phase 1: no schema, no approval, no steering, no fork |

`[V]` `packages/tui/src/cli/contract.ts:187`, `packages/tui/src/acp/agent.ts:663`,
`packages/code-sdk/README.md:334`

**What this means for the fleet.** Batch work belongs on `exec`; long-running interactive work
belongs on ACP; the SDKs are convenient for batch only. A controller that needs steering must
speak ACP, and a controller that speaks ACP must accept one connection per process and a stdio
transport. This is the single most important architectural fact in this document, and it is not
stated anywhere in the repository's public docs.

## Benchmark method

### Scoring rubric

Scores are `[J]`, on a 0–4 scale, weighted for a fleet operator rather than a single developer.

| Score | Meaning |
| --- | --- |
| 0 | Absent |
| 1 | Possible, but undocumented and unstable |
| 2 | Documented, partial, or requires scraping internals |
| 3 | Documented and tested; usable in production automation |
| 4 | Documented, tested, and defensible to an enterprise reviewer (audit, limits, failure taxonomy) |

Weights: automation 35%, connectivity 25%, agents 20%, context 20%. The weights encode the fleet's
own dependency order: a worker that cannot be started reliably cannot use its providers, and a
worker that cannot be steered cannot be parallelized safely.

### What this document does not measure

- **Task quality** (does the model solve the ticket) — requires a scored task suite, not a feature
  comparison. The only executable harness in the repository, `scripts/perf`, measures duration,
  CPU seconds and RSS, not answer quality or tokens. `[V]` `scripts/perf/report.mjs:98`
- **Token cost and latency per task** — the four products bill differently; a fair comparison needs
  a fixed task set and a fixed budget per run.
- **Live-service acceptance** — no provider call was made while writing this.
- **Cross-platform behavior** — no Windows or Linux run was performed. Windows sections describe
  documented state and queued branch work, not a measured run.
- **Security review of competitor products** — their sandbox and permission models are quoted from
  documentation, not audited.

## Axis 1 — Steerability and automation

### 1.1 Invocation contract

| Capability | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| Non-interactive entry | `mcode exec [prompt]` `[V]` | `claude -p` `[E1]` | `codex exec` `[E2]` | `gemini -p` `[E4]` |
| Prompt from stdin | `--input -` with `--input-format text\|json` `[V]` | pipes into `-p`; `--input-format` `[E1]` | `PROMPT` accepts `-` `[E2]` | stdin appended to `-p` `[E3]` |
| Output formats | `text`, `json`, `stream-json` `[V]` | `text`, `json`, `stream-json` `[E1]` | `--json` (NDJSON), text, `-o` last message `[E2]` | `text`, `json`, `stream-json` `[E3]` |
| Structured final answer | `--output-schema` (Ajv validation) `[V]` | `--json-schema` `[E1]` | `--output-schema` `[E2]` | none documented `[E3]` |
| Last message to file | `-o/--output-last-message` `[V]` | not documented `[E1]` | `--output-last-message` `[E2]` | not documented `[E3]` |
| Streaming deltas | item-level `item.updated` + deltas `[V]` | `--include-partial-messages` `[E1]` | event stream `[E2]` | `message` chunks `[E4]` |
| Turn/step limit | `--max-steps` `[V]` | `--max-turns` `[E1]` | not documented `[E2]` | turn-limit exit `53` `[E4]` |
| Cost/limit guard | `--timeout`, `limit_exceeded` status `[V]` | `--max-budget-usd` `[E1]` | not documented `[E2]` | not documented `[E3]` |
| Working directory | `--cwd` `[V]` | `--add-dir` `[E1]` | `--cd`, `--add-dir` `[E2]` | `--include-directories` `[E3]` |
| Second opinion model | `--advisor` `[V]` | `--advisor` `[E1]` | not documented `[E2]` | not documented `[E3]` |
| Prompt replacement | `--system-prompt-file`, `--append-system-prompt(-file)` `[V]` | same two forms `[E1]` | not documented `[E2]` | settings-based `[E3]` |
| Model pinning | `--model provider/model#variant` `[V]` | `--model`, `--fallback-model` `[E1]` | `--model` `[E2]` | `--model` (default `auto`) `[E3]` |
| Caller-chosen session id | absent from `exec`; runtime can reserve ids `[V]` | `--session-id` UUID `[E1]` | `resume [id]` `[E2]` | `--resume <uuid>` `[E3]` |
| Diagnostics directory | `--diagnostics-dir` `[V]` | `--debug-file` `[E1]` | not documented `[E2]` | not documented `[E3]` |

Anchors for the `mcode` column: `packages/tui/src/cli/contract.ts:187` (exec options),
`packages/tui/src/headless/invocation.ts:136` (output formats), `packages/tui/src/headless/contract.ts:71`
(schema validation), `docs/tui-capabilities.md:235` (system prompt slots).

`mcode` matches the reference CLIs on invocation and output shape, and it is the only one that
combines a schema-validated final answer with a diagnostics directory on the same command. It loses
on exactly two rows: **caller-chosen session identity** and **multi-root workspaces**.

### 1.2 Event and output contract

`mcode exec --output-format stream-json` emits one JSON object per line. The event set is
`exec.started`, `session.started`/`session.resumed`, `turn.started`,
`item.started`/`item.updated`/`item.completed`, `turn.completed`, `turn.failed`, `model.replaced`
and the terminal `exec.completed`. `[V]` `packages/tui/src/headless/events.ts:11`

Three properties make this contract better than a typical NDJSON dump — with three consumer rules
that Stage 2 review added:

- Every event carries `schemaVersion: 1`, a monotonic `sequence`, `timestampMs`, `runId`,
  `sessionId` and `turnId`, so a consumer can dedupe, reorder-detect and correlate without extra
  state. `[V]` `packages/tui/src/headless/events.ts:142` The `sequence` is monotonic **per run**,
  not per session: a resumed run is a new process and starts at 1 again with the same `sessionId`
  and a new `turnId`, so dedup keys must include `turnId`. `item.started` re-emits after resume
  because item projection is in-memory.
- Terminal state is a single event carrying `status`, `usage`, `requestedModel`, the resolved
  model, and a `modelReplacement` when the runtime substituted one. `[V]`
  `packages/tui/src/headless/contract.ts:37` The completion batch is ordered
  `turn.completed`/`turn.failed`, then `model.replaced` (only on substitution), then
  `exec.completed` — a consumer that stops at the turn event loses the result, and `model.replaced`
  never appears mid-stream. `[V]` `packages/tui/src/headless/events.ts:85`
- Diagnostics go to stderr after the terminal result, so stdout stays machine-parseable — except on
  the broken-pipe exit, where diagnostics are suppressed. `[V]`
  `packages/tui/src/headless/runner.ts:520`. If the process dies before the first turn event, the
  startup events are collapsed into the completion batch, and a process that dies before any event
  leaves the consumer with no `sessionId` at all; `--output-format json` and `text` emit no events
  by design, which is A7's fallback case.

With `--output-schema`, the final answer is parsed as JSON and validated; an empty answer, invalid
JSON or schema mismatch becomes a failed result rather than text a host has to guess about. `[V]`
`packages/tui/src/headless/contract.ts:71`. Three consumer rules matter here: the raw answer is
**discarded** when validation fails (the result carries only the typed error, nothing to repair
from), validation runs **only** for `succeeded` outcomes, and `--output-last-message` writes the
unvalidated last message independently of the schema — the file and the validated result can
diverge. `[V]` `packages/tui/src/headless/contract.ts:112` The schema is **validated, not injected
into the prompt**, so a model that ignores the instruction fails the run — which is the safer
default for automation, and the opposite of what the SDK README states explicitly when it lists
`outputSchema` under Phase 1 (with its own reason: hosted models not following schemas reliably).
`[V]` `packages/code-sdk/README.md:334`

### 1.3 Exit codes and failure taxonomy

| Code | `mcode` meaning | Retryable? `[J]` |
| --- | --- | --- |
| 0 | success, `exec.completed` present | — |
| 1 | parse/usage error from the argument parser; also any error outside the exec flow (the main catch-all sets it) | No |
| 2 | invalid invocation detected after parsing (bad `--permission`, missing prompt, bad format) | No |
| 3 | run failed, category `config` | No |
| 4 | run failed, category `runtime` — retryability is per error, not per code: `INTERACTION_NOT_AVAILABLE` is `retryable: false`, and `STRUCTURED_OUTPUT_INVALID` is flagged `retryable: true` while being deterministic; read `result.error.retryable` instead of the code | Per error flag |
| 6 | timeout | Yes, with a larger budget |
| 7 | step limit exceeded | Yes, with a larger limit |
| 70 | internal failure, reached only through exec-flow error classification | Once, then escalate |
| 130 | cancelled by signal; on Windows the hard kill means this path cannot complete | No, unless intentional |
| 141 | broken pipe (consumer closed stdout); no `exec.completed` guarantee, and stderr diagnostics are suppressed on this exit | No |

Sources: `packages/tui/src/headless/exit-policy.ts:4` (codes), `:41` (mapping),
`packages/tui/src/cli/main.ts:237` (errors outside the exec flow exit 1 through the main
catch-all), `packages/code-sdk/README.md:249` (public mapping). `[T]`
`packages/code-sdk/test/exit-codes.test.ts`

The `1` versus `2` split is a real trap for a supervisor: a typo in a flag is indistinguishable
from a crash if the host treats every non-zero exit as an internal error. Track A4 encodes the
distinction. `[J]`

Competitor comparison is not flattering to them: Claude Code documents exit codes only for
`auth status`, `daemon status` and `ultrareview`; Codex CLI publishes none; Gemini CLI documents
`0`, `1`, `42` (input error) and `53` (turn limit). `[E1]` `[E2]` `[E4]`

The remaining gap inside `mcode` is the **absence of a retry contract**: the SDK never retries,
because replaying writes with unknown outcomes is unsafe, and points at
`resumeThread(error.sessionId)` instead. `[V]` `packages/code-sdk/README.md:281`

### 1.4 Resume, hydration and reproducibility

| Question | Answer | Class |
| --- | --- | --- |
| What identifies a session? | `mvs_` plus 32 hex characters; the runtime can reserve a caller-supplied id that matches the pattern | `[V]` `record-service.ts:209` |
| Can `exec` choose it up front? | No flag; ACP `session/new` reserves one internally | `[V]` |
| What is restored? | Persisted canonical history (JSONL per session), revision + stable message ids | `[V]` `packages/harness/src/agent-host/history/durable-canonical-history-store.ts:25` |
| Is resume deterministic? | Selection is deterministic (`--session` id, or `--continue` by recency in the workspace); ids themselves are random | `[V]` `packages/tui/src/headless/runner.ts:738` |
| What does resume reject? | Archived sessions, sub-agent sessions, and a `--cwd` that does not match the session's workspace | `[V]` `packages/tui/src/headless/runner.ts:764` |
| Can a session be forked? | Over ACP `session/fork`; not in the SDK | `[V]` `packages/tui/src/acp/agent.ts:890` |
| Concurrent turns on one thread? | Rejected with `ThreadBusyError`; turns are not queued | `[V]` |

For a fleet this is workable but not clean: a supervisor that loses the first event of a run loses
the id, and must then discover the session by recency — which is exactly the race `--continue` can
lose under concurrency. Workpackage B2 wires the already-supported reserved id into `exec`.

One more consumption rule: an ACP session that is reserved but not yet materialized answers
`queue/list`, `goal/get`, `delegation/get` and friends with **fabricated empty payloads** —
indistinguishable from "nothing there". The first write materializes the session as a side effect.
A controller must therefore not treat an empty read as evidence about the session's history.
`[V]` `packages/tui/src/acp/extensions.ts` (`isRuntimeSessionPending`)

### 1.5 Diagnostics

`mcode` writes structured runtime logs under the data directory
(`<dataDir>/v2/observability/logs/runtime-<YYYYMMDDHH>[.N].log`), keeps a separate `im-runtime-`
log family, offers `--diagnostics-dir` per run, and has a read-only `/doctor` slash command in the
TUI. `[V]` `packages/shared/src/local-runtime-logging/logger.ts:33`,
`packages/shared/src/local-runtime-logging/im-logger.ts:20`, `docs/tui-capabilities.md:350`

Claude Code offers `--debug` with category filters and `--debug-file`, a more precise instrument
for a support engineer. `[E1]` Codex and Gemini expose `--debug` without categories. `[E2]` `[E3]`
The `mcode` gap is **selectability**: no documented flag raises verbosity for one subsystem on one
run, and the `--diagnostics-dir` artifact format is not described in any public document.

### 1.6 Windows shim stability

This is the weakest section of the comparison and the one that matters most to this fleet, which
runs Windows hosts.

Documented state:

- The release matrix builds Linux and macOS only. `[V]` `scripts/lib/cli-release.mjs:30`
- The installation guide states that GitHub archive installation is validated on Linux and macOS
  and that **Windows package acceptance is currently not run**. `[V]` `docs/installation.md:23`
- Windows CI and source-candidate validation are described as temporarily paused. `[V]`
  `docs/installation.md` (source-build section)
- The SDK documents that on Windows `SIGTERM` cannot be caught, so cancellation is a hard kill and
  the runtime may leave the turn unfinished; graceful cancellation "needs a signal-independent
  cancel channel in the CLI". `[V]` `packages/code-sdk/README.md:324`
- The SDK's CLI resolution deliberately never starts the CLI through a shell: it follows
  `mcode.cmd` / `mcode.ps1` to the JS entry and runs it with `process.execPath`, and it recognizes
  the official installer's `current` release pointer. `[V]` `packages/code-sdk/README.md:74`,
  `packages/code-sdk/src/project-bin.ts:86`
- The agent's own shell is not `cmd.exe`. On Windows the Bash tool resolves PowerShell 7, then
  Windows PowerShell 5.1, then Git Bash, so `rm`/`ls` behave as POSIX only when a POSIX shell is
  actually present. `[V]` `packages/local-runtime-v2/src/service/agent-shell/contracts.ts:49`,
  `third_party/pi-mono/packages/coding-agent/src/utils/shell.ts:60`

What is already queued but unmerged: thirteen `*-v085` branches, all based on the current `HEAD`,
holding Windows work from CI enablement to quoting fixes (Appendix A). Two are worth quoting
because they show the real failure mode:

- A `cmd.exe` command line built from arguments had no escape for `"` and expanded `%VAR%`; a
  launcher path containing a quote could break out of the quoted argument. The fix stopped
  building a command line at all and starts npm as a JS entry with the current Node binary.
- The Windows packaging acceptance budget was 240 s while the measured suites needed about 105 s
  plus 242 s, so the gate failed with `ETIMEDOUT` before validating anything.

Both are process-level defects, not product-logic defects, and neither appears in a Unix CI run.
That is why the branch count is the honest metric.

### 1.7 Axis 1 findings

| ID | Severity | Finding | Evidence |
| --- | --- | --- | --- |
| S1 | High | Windows is not a supported release platform; no Windows artifact and no acceptance run | `docs/installation.md:23`, `scripts/lib/cli-release.mjs:30` |
| S2 | Medium | `--output-schema` exists in the CLI but not in either SDK, so SDK users cannot reach it | `packages/tui/src/headless/contract.ts:71`, `packages/code-sdk/README.md:334` |
| S3 | Medium | No caller-chosen session id on `exec`, although the runtime supports reserved ids | `record-service.ts:209`, `packages/tui/src/cli/contract.ts:187` |
| S4 | Medium | Graceful cancellation is impossible on Windows | `packages/code-sdk/README.md:324` |
| S5 | Medium | No per-subsystem debug selector; `--diagnostics-dir` format undocumented | `packages/tui/src/cli/contract.ts:187` |
| S6 | Low | Exit `1` (parser) and exit `2` (invalid invocation) are easy to conflate in a supervisor | `packages/tui/src/cli/main.ts:214` |
| S7 | Medium | `docs/tui-capabilities.md` documents a 300 s stream-idle bound; the code default is 60 min | `docs/tui-capabilities.md:101`, `packages/agent-core/src/pi-turn-runner/defaults.ts:50` |
| S8 | Medium | No multi-root workspace: `exec` has no `--add-dir`, ACP rejects `additionalDirectories` | `packages/tui/src/acp/agent.ts:2105` |

## Axis 2 — Connectivity and ecosystem

### 2.1 Provider routing

`mcode` routes through a model catalog with per-session resolution, not a single vendor client.
The catalog is the vendored `pi-ai` registry, and it is large: 35 distinct provider ids ship in
`models.generated.ts` (counted as the distinct `provider:` field values), including `minimax`,
`minimax-cn`, `anthropic`, `openai`, the Azure responses variant, `google`, `google-vertex`,
`amazon-bedrock`, `deepseek`, `openrouter`, `nvidia`, `cerebras`, `groq`, `moonshotai`,
`kimi-coding`, `xai`, `xiaomi`, `github-copilot` and the two Z.AI ids `zai` / `zai-coding-cn`.
`[V]` `third_party/pi-mono/packages/ai/src/models.generated.ts`

Mapping the vendors this fleet cares about onto that list:

| Need | Built-in id | Class |
| --- | --- | --- |
| MiniMax managed / API key | `minimax`, `minimax-cn` as provider ids; `minimax_api` is the model-source marker for the API-key managed route, not a provider id | `[V]` |
| GLM / Zhipu | `zai`, `zai-coding-cn` (the literal id `zhipu` exists only as a BYOK preset key) | `[V]` |
| NVIDIA NIM | `nvidia` | `[V]` |
| Free / routed tiers | `openrouter`, `opencode`, `opencode-go`, or any custom base URL | `[V]` |

The BYOK surface is deeper than "bring a key":

- `custom_provider.<key>` accepts a literal key or a whole-string `${VAR}` environment reference,
  resolved on read and never written back. `[V]` `packages/config/src/credential-reference.ts:15`
- Four request shapes are validated: `anthropic-messages`, `openai-completions`,
  `openai-responses`, `google-generative-ai`. `[V]` `packages/tui/src/provider/contract.ts:3`
- Base URLs are normalized (a trailing `/v1`, `/v1/messages`, `/chat/completions` or `/responses`
  is stripped) and the request path is rebuilt per shape. `[V]`
  `packages/local-runtime-v2/src/service/model-system/connectivity/provider-request.ts:121`
- Custom headers merge provider-level then model-level, case-insensitively. `[V]`
  `packages/local-runtime/src/model-provider/provider-request.ts:78`
- Several keys per provider rotate on 401/402/403/429 with per-key rest windows — real failover at
  the credential level, though never across models or providers. `[V]`
  `packages/local-runtime-v2/src/service/model-system/byok-keys/key-lifecycle.ts:145`

Competitors are narrower by design: Claude Code talks to Anthropic models (plus Bedrock/Vertex
deployment paths), Codex CLI to OpenAI models with an `--oss` local-provider escape hatch, Gemini
CLI to Gemini models with a `ModelAvailabilityService` fallback chain. `[E1]` `[E2]` `[E3]` `[E11]`
`mcode` is the only one of the four where "use a different vendor for this run" is a flag, not a
deployment.

### 2.2 Fallback and failure behavior

| Behavior | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| Cross-provider failover | Absent by design: the resolver refuses to switch providers `[V]` `local-model-resolver.ts:348` | `--fallback-model` list `[E1]` | not documented `[E2]` | policy-driven fallback, prompts by default `[E11]` |
| Credential failover | Multi-key rotation inside one provider `[V]` | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |
| Retry policy | 10 retries, jittered exponential, 5 s base, 30 s cap, 5 min window `[V]` | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |
| First-response timeout | 300 s `[V]` `packages/agent-core/src/pi-turn-runner/defaults.ts:34` | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |
| Stream-idle timeout | 60 min `[V]` `defaults.ts:50`; the public doc still says 300 s | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |
| Proxy | HTTP + SOCKS5, loopback always in `NO_PROXY` `[V]` | environment proxy `[E1]` | environment proxy `[E2]` | environment proxy `[E3]` |
| Offline startup | `MCODE_OFFLINE`/`DO_NOT_TRACK` gate startup and background checks only `[V]` | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |

Two corrections to the marketing reading of these rows:

1. The retry machinery is better than the docs suggest: separate first-event and stream-idle
   bounds, a 20-minute overall request limit, terminal classification for auth and quota errors,
   and an offline-aware wait that is not charged to the retry budget. `[V]`
   `packages/agent-core/src/pi-turn-runner/llm-retry.ts:148`
2. The published numbers are stale. `docs/tui-capabilities.md:101` describes a 300-second silent
   stream as a failure; the current default is 60 minutes, deliberately, because long-thinking
   models can generate for over 30 minutes behind a buffering gateway. `[V]`
   A host that sizes its watchdog from the document would kill healthy runs. This is finding S7.

`MCODE_OFFLINE` is also not an offline mode: it gates startup notices and catalog refresh, not
model requests, MCP connections or explicit discovery. `[V]`
`packages/config/src/telemetry-policy.ts:7`

### 2.3 MCP

| Question | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| MCP client | Yes: pool, name registry, project config `[V]` | Yes `[E1]` | Yes `[E2]` | Yes `[E3]` |
| Transports | stdio, streamable HTTP, SSE `[V]` | stdio, SSE, HTTP `[E1]` | stdio, HTTP `[E2]` | stdio, HTTP `[E3]` |
| Server mode | No user-facing MCP server; ACP is the control surface `[V]` | Not documented as a server `[E1]` | `mcp-server` removed `[E2]` | Not documented as a server `[E3]` |
| OAuth | `mcode mcp login/logout`, loopback callback, 0600 store `[V]` | `claude mcp login/logout` `[E1]` | `codex mcp login/logout` `[E2]` | `gemini mcp auth` `[E3]` |
| Project config | `.mcp.json`, read-only, no upward search `[V]` | `.mcp.json` `[E1]` | `config.toml` `[E2]` | `settings.json` `[E3]` |
| Precedence | ACP session > project > profile, whole-entry `[V]` | documented `[E1]` | documented `[E2]` | documented `[E3]` |
| Tool namespacing | `mcp__<server>__<tool>`, persisted registry `[V]` | documented `[E1]` | documented `[E2]` | documented `[E3]` |
| Large catalogs | `tool_search` defers above 64 tools `[V]` | not documented `[E1]` | not documented `[E2]` | not documented `[E3]` |

Anchors: `packages/agent-modules/mcp/src/runtime/transport/factory.ts:19`,
`packages/local-runtime-v2/src/service/mcp/project-config.ts:21`,
`packages/agent-modules/mcp/src/runtime/tool-name.ts:20`,
`packages/agent-tools/src/mcp-disclosure/plan.ts:40`.

This axis is at parity on features and ahead on two operational details: a persisted name registry
so a reconnecting server cannot inherit another server's tool names, and progressive disclosure
for large catalogs — which matters when an enterprise account exposes hundreds of tools.

`mcode` also speaks **ACP** as a first-class mode, which is what an IDE or a fleet controller
should use instead of scraping a terminal. `[V]` `packages/tui/src/cli/program.ts:169` Gemini CLI
has the same idea behind `--acp`, with an explicit JSON-RPC method list (`initialize`,
`newSession`, `loadSession`, `prompt`, `cancel`, `setSessionMode`). `[E9]` Claude Code and Codex
offer app-server/daemon surfaces instead. `[E1]` `[E2]`

### 2.4 LSP

**Absent in all four.** A repository-wide search for `lsp`, `language server` and `textDocument/`
finds no implementation and no dependency; the built-in tool set is `read`, `write`, `edit`,
`bash`, `grep`, `glob`, `todowrite` and `task`, with no diagnostics tool. The word "diagnostics"
in this repository means telemetry or stream diagnostics. `[V]`
`packages/agent-core/src/tools/builtin-defs.ts:21`

This is stated explicitly so the topic can be closed: an "LSP requirement" in an enterprise
checklist is satisfied by an MCP bridge, not by a CLI feature, and adding a native LSP client
would be a new product surface with no competitor precedent to copy.

## Axis 3 — Agents and agent swarms

### 3.1 Subagent isolation

`mcode` implements subagents as child sessions inside one runtime process, through the `task` tool
family (`task`, `task_append`, `task_query`, `task_output`, `task_stop`). `[V]`
`packages/agent-tools/src/desktop/builtin-defs.ts:397`

| Property | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| Isolation unit | Child Session, same process; no parent transcript; inherits workspace and run location `[V]` | Separate context window; optional worktree `[E6]` | Separate agent thread `[E8]` | Agent/skill sessions `[E3]` |
| Parent sees | Final result at terminal state; the child transcript is readable through its Session `[V]` | Summary only `[E6]` | Collected results `[E8]` | Result |
| Concurrency cap | `subagent.maxConcurrentPerSession`, default 4, enforced in turn admission with `SUBAGENT_CONCURRENCY_LIMIT` `[V]` | ≥20 by default, env-raised `[E6]` | `agents.max_concurrent_threads_per_session` `[E8]` | not documented `[E3]` |
| Nesting depth | 1: `task` and `task_append` are blocked on the task-child surface `[V]` | 3 by default `[E6]` | `agents.max_depth` default 1 `[E8]` | not documented `[E3]` |
| Per-agent model | task override → target agent → parent Session `[V]` | `model` in agent frontmatter `[E6]` | `default_subagent_model` `[E8]` | not documented `[E3]` |
| Agent roles | Packaged roles only (explore, worker, verifier, coordinator) `[V]` | Markdown + YAML frontmatter `[E6]` | TOML per agent `[E8]` | not documented `[E3]` |

`[E8]` is a vendor-documentation summary, not a directly fetched page; re-verify before citing it
in an upstream issue.

### 3.2 Control, progress and kill

This is where `mcode` is much stronger than its SDK suggests:

- A user stop cancels background Bash commands and subagents owned by the conversation, including
  work spawned by their child turns, and suppresses completion notices for those tasks. Both stop
  policies default to true. `[V]` `docs/tui-capabilities.md:157`,
  `packages/config/src/conversation-config.ts:42`
- Background tasks expose ids (`bg_<uuid>`), byte-offset reads and terminal results through
  `task_output`, with a 30-second wait cap and a no-progress breaker. `[V]`
  `docs/tui-capabilities.md:138`, `packages/agent-tools/src/desktop/local-task-control.ts:26`
- `task_append` merges a message into a running child turn (`steered`), starts a new one
  (`activated`), or replays (`duplicate`). `[V]`
  `packages/agent-tools/src/desktop/builtin-defs.ts:414`
- Steering is implemented in the runtime, with a tested requeue fallback when the history write
  fails, and a true LLM-call preemption for the trusted main conversation. `[T]` `[V]`
  `packages/local-runtime-v2/src/service/turn-system/execution/steering/steering-requeue.test.ts`,
  `packages/harness/src/agent-host/execution/user-steering-preemption.ts:57`
- ACP exposes steering, queueing, goals and delegation as methods
  (`mcode/session/steer`, queue enqueue/update/delete/steer, goal get/create/patch/clear,
  delegation get/stop/message/transcript) plus `session/cancel` and `session/fork`. `[V]`
  `packages/tui/src/acp/extensions.ts:28`, `packages/tui/src/acp/agent.ts:1660`. Goal methods are
  advertised at `initialize` only while the goal feature flag is on; handlers reject at request
  time when it is off, so a controller must read the advertised method list rather than hard-code
  names. `[V]` `packages/tui/src/acp/extensions.ts:60`
- ACP also implements `session/requestPermission`, so an ACP client can answer approvals. `[V]`
  `packages/tui/src/acp/interactions.ts:575`. Decisions **fail closed**: a client error, an
  unknown option, or an answer that arrives after the interaction stopped being current is
  rewritten to deny, and a terminated request produces no reply at all — a controller must treat
  a disappearing request as terminal, not as pending.
- ACP operates under caps a fleet controller must plan around: 8 concurrent `new`/`fork`
  operations, 8 active and 64 pending interactions, up to 600 s admission wait for a busy
  session, permission mode is process-wide rather than per session, `mcode/session/steer` joins
  only a turn the same ACP prompt started (no queue fallback), and a second client connection is
  closed while the one-client latch never resets. `[V]` `packages/tui/src/acp/agent.ts`
- The runaway guard is a deterministic loop detector with one reminder per turn; it is not a token
  or turn budget. `[V]` `packages/agent-modules/runaway-guard/src/guard.ts:19`
- Hooks fire on `SubagentStart`/`SubagentStop`, giving a controller progress signals without
  polling. They are synchronous command handlers only: 5 s default, 10 s maximum, 64 handlers and
  64 KiB output caps. `[V]` `packages/agent-modules/plugin-hooks/src/parser.ts:12`

The gap is **which surface exposes it**: the SDK lists steering, interrupt-continuation and
forking as unavailable in Phase 1. `[V]` `packages/code-sdk/README.md:334` A fleet that needs
control must speak ACP, and ACP has two constraints: one client per process and stdio only. `[V]`
`packages/tui/src/acp/stdio.ts:21`

### 3.3 Worktrees, locking and concurrent writers

Worktree support exists at four layers, and the gap is narrower than a first read suggests:

- A run-location model of `current | new-worktree | existing-worktree`. `[V]`
  `packages/agent-modules/conversation-contract/src/index.ts:73`
- Creation runs `git worktree add` with a safe branch name, a pinned base and rollback — and the
  rollback on a failed `worktree add` deletes only the pinned branch, leaving no directory
  cleanup (acceptable, since the checkout itself failed). `[V]`
  `packages/local-runtime-v2/src/service/session-system/sessions/support/run-location.ts:114`
- The agent-facing `session_create` tool accepts `location.mode`, `branch`, `base` and
  `worktree_dir`. `[V]` `packages/agent-tools/src/desktop/local-session-create-tool.ts:48`
- A file service lists, adds and removes worktrees, refusing the main checkout, active sessions,
  locked entries and dirty trees. `[V]` `packages/local-runtime/src/files/worktrees.ts:30`,
  `packages/local-runtime/src/files/managed-worktrees.ts:127`
- Fork into an isolated worktree is implemented with an ownership token, a fingerprint and a
  cleanup/compensation path. `[V]`
  `packages/local-runtime-v2/src/infra/git/fork-worktree-adapter.ts:135`,
  `packages/local-runtime-v2/src/application/session/conversation-fork-recovery.ts:257`

What is missing is a **CLI and ACP switch**: `mcode exec` has no `--worktree`, and both the TUI fork
flow and ACP `session/fork` pass `createIsolatedWorktree: false`. `[V]`
`packages/tui/src/tui/controller/session-fork-flow.ts:61`, `packages/tui/src/acp/agent.ts:931`.
Subagents inherit the parent's run location, so parallel subagents share one working tree unless
the parent Session itself was created in a worktree. `[V]`
`packages/local-runtime/src/background-task/runner.ts:93`

Locking is stronger than "none" and weaker than a multi-writer protocol:

- A session-level execution lock in SQLite with a 30-minute lease (`DEFAULT_LEASE_MS` in
  `packages/local-runtime-v2/src/service/turn-system/persistence/turn.repository.ts:53`), periodic
  renewal while the turn runs, and expired-lease recovery prevents two turns on one session. `[V]`
  `packages/local-runtime-v2/src/infra/db/schema/turn.ts:26`,
  `packages/local-runtime-v2/src/service/turn-system/persistence/turn-lease-recovery.ts:122`
- File writes use an in-process per-file mutex plus a per-session read ledger: `write` refuses
  `WRITE_NOT_READ` and `WRITE_STALE_READ` when the file changed after it was read. `[V]`
  `third_party/pi-mono/packages/coding-agent/src/core/tools/file-mutation-queue.ts:19`,
  `packages/agent-tools/src/shared/file-read-ledger.ts:143`
- `edit` does not consult that ledger for refusal, and there is no cross-process per-file lock or
  file-claim registry, so two sessions can still race an edit. `[V]`
  `packages/agent-tools/src/desktop/local-pi-tools.ts:365`
- Config, permission and OAuth stores use `proper-lockfile`; that is host bookkeeping, not agent
  coordination. `[V]` `packages/local-runtime/src/config/update.ts:86`
- The session-lock lease renews while the turn runs (renewal timer at half the lease interval), so
  the 30-minute bound is an owner-death recovery window, not a turn-length limit. `[V]`
  `packages/local-runtime-v2/src/service/turn-system/execution/turn-controller/turn.controller.ts:114`

Competitors: Claude Code has `--worktree`/`-w` and an `isolation: worktree` agent field; Codex has
`--worktree`; Gemini has `-w/--worktree`. `[E1]` `[E6]` `[E2]` `[E3]`

The cheapest high-value change is therefore not "build worktrees" but "expose the existing
run-location modes on `exec` and ACP" (B5), plus a ledger check in `edit` if parallel workers are
expected. The most dangerous thing to leave open is two sessions editing one tree with only a
stale-read check on one of the two write paths.

### 3.4 Axis 3 findings

| ID | Severity | Finding | Evidence |
| --- | --- | --- | --- |
| A1 | High | Worktrees are implemented and reachable through `session_create`, but `exec` has no flag, ACP fork forces them off, and subagents share the parent's tree | `run-location.ts:114`, `local-session-create-tool.ts:47`, `acp/agent.ts:931` |
| A2 | High | Steering and fork exist in the runtime and ACP, but not in the SDK | `packages/code-sdk/README.md:334` |
| A3 | Low | Subagent concurrency is configurable but undocumented; nesting is blocked at depth 1 without a published limit | `subagent-config.ts:3`, `local-turn-tool-catalog.ts:878` |
| A4 | Low | Packaged agent roles only; no user-defined agent format comparable to Claude's or Codex's | `assets/agents/explore/agent.md:1` |
| A5 | Info | Stop-cascade, `task_append` modes and background-task semantics are unusually well specified | `docs/tui-capabilities.md:157` |
| A6 | Medium | No cross-process per-file lock; `edit` ignores the stale-read ledger, so concurrent editors can race | `file-read-ledger.ts:143`, `local-pi-tools.ts:365` |

## Axis 4 — Context and long-term memory

### 4.1 Compaction

The automatic trigger is computed per request in `resolveCompactionTokenBudget`, not by a flat
percentage: it caps the provider input limit at `min(0.95 × window, window − 16384,
window − effectiveOutput − 2048)`, reserves `min(configuredOutput, window/4)` for output, and takes
95% of the remainder. `[V]` `packages/agent-modules/context-manager/src/provider-budget.ts:19`

Worked examples from that code: a 512K window with a 128K output budget triggers at 364,800 tokens
(71.25%); a 1M window at 828,400 (82.8%). `[V]` This matches the public description's "roughly 70%
to 95%" range and is more precise than a single percentage. `[V]` `docs/tui-capabilities.md:113`

| Property | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| Trigger | Formula above, configurable downward `[V]` | Automatic near a model-dependent window; `/autocompact` sets tokens `[E10]` | Auto-compact limit in config `[E2]` | `model.compressionThreshold` default `0.5` `[E12]` |
| Configurability | `contextManagement.compactionTriggerAt`, can only lower the trigger `[V]` | `/autocompact`, env override `[E10]` | config key `[E2]` | threshold plus history-window budgets `[E12]` |
| Method | One LLM checkpoint replacing history, with a versioned appendix (recent queries, todos, background cadence, subagent snapshot) `[V]` | Structured summary with focus instructions `[E10]` | summary `[E2]` | compress `[E3]` |
| Dedicated compaction model | `compaction.model` with modes `off`/`cache_expired`/`always` `[V]` | not documented `[E10]` | not documented `[E2]` | not documented `[E3]` |
| Manual compaction | `/compact` `[V]` | `/compact` `[E10]` | `/compact` `[E2]` | `/compress` `[E3]` |
| Rewind | `/rewind`, side conversations `/btw` `[V]` | `/rewind` with summarize-from-here `[E10]` | not documented `[E2]` | `/rewind`, `/restore` `[E3]` |

Anchors: `packages/harness/src/compaction/algorithm/compact-context.ts:110` (method),
`packages/harness/src/compaction/algorithm/checkpoint-format.ts:115` (what the summary keeps),
`packages/harness/src/agent-host/compaction/model/compaction-model-plan.ts:62` (dedicated model).

Two details are better than the competitors' documented behavior — with one boundary Stage 2
added:

- **Fail-open, except on timeout**: if automatic compaction fails, the turn proceeds with the
  pre-compaction history rather than failing; a segment-compaction **timeout** is the exception
  and aborts the turn (`SEGMENT_COMPACTION_TIMEOUT`). `[V]`
  `packages/harness/src/agent-host/compaction/context-compaction.ts:620`
- **Candidate ladder**: before giving up, compaction degrades through full history, tool bodies
  replaced, media replaced, middle deletion, and a minimal genuine user query. `[V]`
  `packages/harness/src/compaction/algorithm/compact-context.ts:389`
- The `contextManagement.compactionTriggerAt` downward-only override applies to the standard
  path only; segment-profile budgets never apply it. `[V]`
  `packages/agent-modules/context-manager/src/provider-budget.ts:132`

What is missing is a published **"what survives compaction" table**. Claude Code documents that
project-root instructions and auto memory are reloaded from disk while nested and path-scoped rules
summarize away. `[E10]` `mcode` has the behavior but not the contract. That table is cheap to write
and expensive to lack: it is the first question an enterprise reviewer asks.

### 4.2 Cross-session memory

`mcode` has two memory generations, both opt-in, and both file-based.

| Mechanism | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- |
| Project instructions | `AGENTS.md` hierarchy, root to cwd, 32 KiB cap, legacy `CLAUDE.md` accepted `[V]` | `CLAUDE.md` hierarchy plus `AGENTS.md` fallback `[E7]` | `AGENTS.md` `[E2]` | `GEMINI.md` hierarchy `[E12]` |
| Agent-written notes | Memory V1/V2 with `memory` tool and `memories_search`/`memories_read` `[V]` | Auto memory in `~/.claude/projects/<project>/memory/` `[E7]` | not documented as a store `[E2]` | `experimental.autoMemory` with inbox review `[E12]` |
| Background consolidation | V2 captures idle sessions after 6 h and consolidates `MEMORY.md`; needs a ≥250K-window model `[V]` | not documented `[E7]` | not documented `[E2]` | experimental `[E12]` |
| Retrieval | Lexical substring search over memory files; BM25 FTS over conversation messages for the coordinator `[V]` | not built in; MCP `[E7]` | not built in `[E2]` | not built in `[E12]` |
| Semantic index / RAG | **Removed** from this distribution `[V]` | not built in `[E7]` | not built in `[E2]` | not built in `[E12]` |

Anchors: `packages/config/src/memory-config.ts:112` (V2 defaults: 6 h idle, 64K capture budget) and
`:137` (`retentionDays: 90`), `packages/harness/src/agent-host/preparation/system-prompt/memory-blocks.ts:27`
(injection, 16 KiB shared budget), `packages/local-runtime-v2/src/service/memory-system/orchestration/memory-files.ts:158`
(lexical search), `packages/local-runtime-v2/src/service/session-system/messages/search-index/search.ts:111`
(FTS5/BM25). The "both opt-in" statement holds for the manifest defaults; in addition, a
plan-dependent rollout (`memory-system/rollout.ts`) can flip memory defaults per account plan, so
a fleet image must pin its own config rather than rely on "opt-in". `[V]`

**A caveat that must not be smoothed over:** the memory domain services, adapters and the
harness-side summary injection exist and are exported, but the background worker composition that
instantiates capture/recall outside tests was not found in this public projection. `[V]` `[N]`
So the subsystem is real, and its availability in the published build is unverified. Do not promise
it to a customer on the strength of the source layout.

The removal of background workspace indexing is a deliberate privacy boundary, not an oversight:
startup no longer collects snapshots or uploads them for indexing. `[V]` `docs/tui-capabilities.md:208`
That makes `mcode` comparable to Claude Code's file-based auto memory and ahead of it on privacy,
but a fleet cannot get retrieval-augmented context from the CLI. Retrieval has to be an external
MCP server or a pre-computed instruction file.

### 4.3 Long-context routing

A router that sends short prompts to a smaller-context tier and long jobs to a larger tier is **not
implemented**. What exists is the substrate: per-model context-window options (400K and 512K, with
an opt-in 1M mode marked `higher_usage`), a per-session effective window, and compaction/trimming
that adapts the request to the selected model rather than switching models. `[V]`
`packages/config/src/minimax-model-catalog.ts:29`, `packages/config/src/minimax-model-catalog.ts:31`

There is no 4M-window model in the catalog and no size-based selection anywhere; the only
context-window comparisons in the code are the memory consolidation floor (250K) and the
coordinator's segment budget. `[V]` `[N]`

Gemini CLI has a documented routing service with fallback policies and an experimental local Gemma
router. `[E11]` Claude Code has `--fallback-model` and `--effort`. `[E1]` Neither routes on context
length as a first-class policy.

This is the one section where the blueprint recommends **not** building the feature upstream. A
context-aware router belongs in the orchestrator, where the task size is known before the CLI is
started; putting it in the CLI would duplicate a decision the host has already made. `[J]`

### 4.4 Axis 4 findings

| ID | Severity | Finding | Evidence |
| --- | --- | --- | --- |
| M1 | Medium | No published "what survives compaction" contract | `docs/tui-capabilities.md:113` |
| M2 | Medium | Memory V2's background composition is not visible in this projection, so availability is unverified | `[N]` |
| M3 | Low | Memory retrieval is lexical; no semantic index by design | `memory-files.ts:158` |
| M4 | Low | Context-aware routing is absent by design; it belongs in the orchestrator | `[J]` |
| M5 | Info | Fail-open compaction plus a degradation ladder is better than the documented competitor behavior | `context-compaction.ts:620` |

## Scorecard

Scores are `[J]`, rounded to half points, with the reason in the cell. They compare *published,
tested* capability, not internal potential.

| Axis | Weight | MiniMax Code | Claude Code | Codex CLI | Gemini CLI |
| --- | --- | --- | --- | --- | --- |
| Automation and steerability | 35% | 3.0 — schema, exit codes, diagnostics; Windows and SDK exposure hold it back | 4.0 — broadest flag surface, hooks, budgets, worktrees | 3.0 — clean exec contract, thin approval/limit surface | 3.0 — clear exit codes, ACP, approval modes |
| Connectivity and ecosystem | 25% | 3.5 — 35 providers, proxy, MCP client, ACP | 3.0 — MCP plus plugins, narrower models | 2.5 — OpenAI-centric, MCP client | 3.0 — MCP, extensions, routing |
| Agents and swarms | 20% | 3.0 — runtime, ACP control and worktrees exist; no CLI/ACP switch, no SDK control | 4.0 — agent files, worktrees, concurrency | 3.0 — agent threads with caps | 2.5 — agents/skills, experimental worktree |
| Context and memory | 20% | 3.5 — formula compaction, dedicated model, two memory generations | 3.5 — best-documented survival rules | 3.0 — compaction plus AGENTS.md | 3.0 — thresholds, hierarchy, experimental memory |
| **Weighted** | 100% | **3.23** | **3.63** | **2.88** | **2.90** |

Read the weighted row carefully: `mcode` is second, four tenths of a point behind Claude Code and
ahead of Codex and Gemini, and its deficit is concentrated in two engineering gaps (Windows
acceptance, no worktree switch on the automation surfaces) plus one packaging gap (SDKs that hide
the product). A quarter of Track B work moves the top score.

The score changed twice during drafting, because the first pass was written before the source
sweep and assumed the SDK's Phase 1 list was the product's feature list. It is not. Scores in a
benchmark document are only as good as the surface they were measured on; that is why the three
surfaces are named explicitly above. `[J]`

## Workpackage A — usable inside the fleet now

Zero product changes. Every item is a host-side integration decision the current CLI, ACP or SDK
already supports.

| ID | Deliverable | Why | Acceptance | Effort |
| --- | --- | --- | --- | --- |
| A1 | Split the integration by surface: `exec` for batch, ACP for control, SDK for convenience | The SDK is the narrowest surface; using it for control work would force reinvention | Two workers: one batch run on `exec`, one steered run over ACP | M |
| A2 | Use `--output-schema` for every machine-consumed result | It already validates and fails closed; prose parsing is avoidable | A non-conforming answer fails the run with a schema error, not a parse guess | S |
| A3 | Pin one SDK version and one CLI minimum version per fleet release | The SDK and CLI version independently | A version matrix in the runbook; upgrades require a green smoke run | S |
| A4 | One data directory per concurrent task | Concurrent `exec` processes sharing a data directory have had limited testing | Two parallel workers, separate directories, no SQLite contention | S |
| A5 | Map exit codes to a retry matrix, including the 1-vs-2 split | `1` is a parser/usage error, `2` an invalid invocation; neither is retryable. For `4`, key the retry decision on `result.error.retryable`, not on the code — the code alone misclassifies `INTERACTION_NOT_AVAILABLE` (non-retryable) and deterministic schema mismatches (flagged retryable) | A table exercised by fault injection per code | M |
| A6 | Treat Windows cancellation as a hard kill | The SDK cannot deliver a catchable signal on Windows, so exit 130 cannot complete there | Every Windows job passes `--timeout`; retries go through `resumeThread`, never a blind replay | S |
| A7 | Capture `sessionId` from the first event and persist it before the turn settles | It is the only recovery handle and it is runtime-issued; a process that dies before any event leaves no handle, so the supervisor needs a recency-search fallback (`--continue`) and must not rely on events from `json`/`text` output formats (they emit none) | Supervisor survives a killed worker and resumes the same session | S |
| A8 | Emit progress from hooks, not log scraping | `SubagentStart`/`SubagentStop`/`PreToolUse`/`Stop` are stable events | One JSON line per event on the supervisor channel | M |
| A9 | Require local NTFS for Windows checkouts | pnpm workspace links need junctions; network volumes fail the preflight | Preflight runs before install and fails closed | S |
| A10 | Keep retrieval outside the CLI | Workspace indexing was removed deliberately; memory retrieval is lexical | Knowledge arrives as an MCP server or a generated instruction file | M |

**A1 and A7 are load-bearing.** Everything else assumes the fleet consumes a published surface and
can name the run it is recovering.

## Workpackage B — upstream PR candidates

Each item is scoped to be reviewable on its own, with a test that fails before the change. None may
be opened before an explicit pre-publish Go; the branch work already exists on the fork (Appendix
A).

### B1 — Windows release acceptance and artifact (highest value)

Merge the thirteen `*-v085` branches in dependency order, extend the package acceptance script to
Windows, add `win32` to the release targets, and only then change `docs/installation.md:23`. The
acceptance script is the first work item, not the matrix: `scripts/verify-cli-release.mjs:14`
throws on any platform outside linux/darwin, its layout assertions assume POSIX paths
(`bin/mcode`, `lib/node_modules`), and the `package-install.json` report is written only after
every assertion passes — a failure produces no report, so "not run", "crashed" and "failed" are
indistinguishable today. The branches split into three layers:

1. **Test portability** (six branches): symlink privilege gating, locale-independent assertions,
   host-separator-agnostic paths, fake-CLI coverage on Windows.
2. **Product fixes** (four branches): create-on-save for `POST /file/save`, long workspace paths
   beyond the child-process limit, live permission-mode reads, `SQLITE_BUSY` retry on immediate
   transactions.
3. **CI and packaging** (two branches): run the npm package acceptance on Windows, then document
   that it runs.

Acceptance: a `package-install.json` with `status: PASS`, `platform: win32` from the acceptance
script — which requires the script port above — plus `pnpm verify --profile package` green on a
Windows host. Do not edit the installation guide before that file exists.

Risk: upstream review capacity for thirteen PRs. Mitigation: land layer 1 as one PR per file group,
and keep layer 2 one fix per PR.

### B2 — Caller-chosen session id on `exec`

The runtime core already reserves a caller-supplied id that matches the `mvs_` pattern (validated,
rejected on bad format), and ACP `session/new` goes through the same reservation machinery with an
internally generated id. Expose the option on `exec` (and in the SDK's thread options), rejecting
duplicates and malformed ids.

Acceptance: a run started with an explicit id is resumable by that id after a simulated crash; a
second run with the same id fails with a distinct error.

This is the smallest, highest-leverage PR in the list: no new state, no new format, one option
threaded through two call sites.

### B3 — Signal-independent cancel channel

The SDK documents the exact need: on Windows `SIGTERM` is a hard kill, so graceful cancellation
needs a channel that is not a signal. A control line on stdin (`{"type":"cancel"}`) in the existing
JSON input mode is the smallest shape that adds no socket.

Acceptance: on Windows, a cancelled run emits `exec.completed` with status `cancelled` and exits
`130` within the shutdown budget; the existing `SIGINT`/`SIGTERM` paths are unchanged on Unix.

### B4 — Expose the existing output-schema contract in both SDKs

The CLI already validates. Add `outputSchema` to the SDK thread/turn options, pass `--output-schema`,
and surface a typed schema error. Optional second step: a prompt hint so hosted models conform more
often — but the validation behavior must not change.

Acceptance: an SDK run with a schema returns a validated object; a non-conforming answer raises a
typed error carrying the Ajv message.

This replaces the larger "build structured output" proposal that an earlier draft contained. It is
a packaging fix, not a runtime feature.

### B5 — Worktree switch on `exec` and ACP

Expose the existing run-location modes (`new-worktree`/`existing-worktree`) on `exec` and in ACP
`session/fork`, instead of forcing `createIsolatedWorktree: false`. Mirror the competitors' flag
shape (`--worktree`/`-w`); the flag name is functional and not a copyrightable surface. `[E1]`
`[E2]` `[E3]`

Acceptance: two sessions on one repository create two worktrees, neither sees the other's edits,
and removing a session removes its worktree only when it is clean. A failed fork compensates
through the existing recovery path. A failed `worktree add` cleans up the pinned branch only
(today's rollback behavior); the acceptance run must show that no worktree directory or branch
survives a failure.

### B6 — Bring SDK control up to ACP parity

Not a new capability: expose what ACP already does through the SDK, in the order a controller needs
it — steering, then queue inspection, then fork. Keep the ACP protocol as the reference
implementation and test both against the same fixture.

Acceptance: an SDK host can queue a message into a running turn and fork a session, with the same
observable end state as the ACP path.

### B7 — Version anchor and documentation drift

Update the three documents that still say 0.7.2, correct the stream-idle figure in
`docs/tui-capabilities.md:99`, add a generated check that documented versions match the manifests,
and document the three programmatic surfaces. Split `packages/code-acp/README.md` so public usage
and release-automation notes are separate files.

Acceptance: a documentation-profile verification run fails if a documented version disagrees with
`package.json`; the stream-idle statement matches `defaults.ts`.

This is the only Track B item that can land without touching runtime code, and it should land first
because every other PR will be reviewed against a repository whose own docs disagree with itself.

### B8 — Publish "what survives compaction"

Document the survival table that Claude Code publishes: project instructions, memory sections,
skills, tool results, todo state, recent files. No code change; it is a documentation PR against
existing, tested behavior (`checkpoint-format.ts:115` is the source of truth).

Acceptance: every row in the table cites the code path or test that guarantees it.

## Sequencing and gates

| Gate | Content | Exit criterion |
| --- | --- | --- |
| G0 | This blueprint | Reviewed; no code changed |
| G1 | Track A, A1–A7 | A fleet worker runs end to end: batch on `exec`, control on ACP, recovery by session id |
| G2 | B7 (docs drift and surface docs) | Documentation profile green; versions agree |
| G3 | B1 layers 1–2 (tests and product fixes) | Windows CI green on the fork; acceptance report exists |
| G4 | B1 layer 3 + release matrix | Windows artifact built; installation guide updated |
| G5 | B2, B3, B4 | Addressable sessions, graceful cancel, schema reachable from the SDK |
| G6 | B5, B6 | Parallel workers and SDK-level control; pre-publish Go required per item |

G2 before G3 is deliberate: the repository should agree with itself before it asks a maintainer to
review platform work. G5 before G6 is deliberate: cancellation and identity are prerequisites for
steering, not independent features.

## Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| The blueprint becomes shelfware | Medium | High | Every workpackage has an acceptance criterion and a gate; no item is "explore" |
| Thirteen Windows PRs stall upstream | High | High | Land tests first, one concern per PR; keep the fork green so the work is never rebased from scratch |
| Competitor facts rot | High | Low | Date-stamped `[E]` markers; re-verify before quoting |
| Feature-count parity becomes the goal | Medium | Medium | The scorecard weights fleet-relevant axes; parity on LSP or MCP-server mode is explicitly not a goal |
| SDK-first integrations hit the Phase 1 ceiling | High | Medium | A1 routes control work to ACP from day one |
| ACP's one-client-per-process limit is discovered late | Medium | Medium | Capacity planning assumes one controller connection per process |
| Zero-code stage is mistaken for validation | Medium | Medium | `[N]` is stated for every unmeasured axis; no acceptance claim is made |

## Open questions

1. Does the maintainer want Windows as a release platform at all, or is WSL the supported answer?
   Everything in B1 is wasted if the answer is WSL.
2. Should the ACP control plane be documented as a public integration surface, or kept as an
   implementation detail? Today it is neither documented nor hidden.
3. Is the memory V2 background worker intentionally excluded from the public projection, or is the
   composition missing by accident? The answer decides whether M2 is a bug or a boundary.
4. Who owns the fleet's SDK pin, and on what cadence is it upgraded?
5. Is `--worktree` acceptable upstream given the sandbox coupling, or is worktree support an
   orchestration concern that belongs outside the CLI?

## Review notes

This blueprint was drafted against four lenses before publication.

- **Expert lens.** The first draft was a forty-row feature matrix. It was cut to four axis tables
  plus one scorecard, because a matrix invites counting and the decision here is not a count. The
  decisive change was structural: the document now names the three programmatic surfaces before it
  compares anything, because comparing an SDK's Phase 1 list against a competitor's CLI produced a
  wrong conclusion in the first draft.
- **Blind-spot scan.** Three omissions were found and added: the version disagreement inside the
  repository, the stream-idle figure that is wrong by a factor of twelve, and the difference
  between capability and exposure on the worktree and SDK surfaces. A fourth — cost and latency —
  is declared out of scope instead of guessed.
- **3D view.** Near: every `mcode` claim has a path or a test. Middle: one runtime, child sessions,
  two transports, three surfaces — the architecture explains why capability and exposure diverge.
  Far: the release pipeline, not the code, is what blocks Windows, and that is a review-capacity
  problem before it is an engineering problem.
- **Advocatus Diaboli.** The strongest objection is that this document compares marketing surfaces
  and will be obsolete in a quarter. The answer is structural: Track A depends only on the
  published contract and survives it; Track B is gated on evidence (acceptance reports, CI runs)
  rather than on the comparison table. The comparison is context, not the plan. A second objection
  — that the first draft's score was wrong — is answered by leaving the correction visible rather
  than silently editing the number. A late source sweep corrected Axis 3 once more: worktree
  creation and session-level locking exist and are reachable through other tools, so the finding is
  "no switch on the automation surfaces", not "no worktrees".

**Stage 2 cross-family review.** After the four-lens pass, an independent model family re-reviewed
the document in three focused slices and every load-bearing claim was re-verified at `path:line`.
No claim was falsified; nine corrections (C1–C9) were applied and are itemized with their anchors
in [the EGM veto record](ENTERPRISE_CLI_EGM_VETO.md), which also lists two reviewer claims that
were examined and rejected (a subagent admission race refuted by the admission transaction's
serialization, and an exit-70-for-uncaught-errors reading refuted by the main catch-all). The
scorecard is unchanged: the corrections sharpen consumer rules and scoping, they do not move any
axis score.

## Appendix A — Unmerged Windows branches

All branches are based on the current `HEAD` and are unmerged. Sizes are `git diff --shortstat`
against `HEAD`.

| Branch | Scope | Size |
| --- | --- | --- |
| `ci/windows-package-acceptance-v085` | CI: run npm package acceptance on Windows; fix the npm invocation and the test budget | 8 files, +232/−32 |
| `test/symlink-privilege-gated-skip-v085` | Tests: gate symlink suites on the Windows privilege | 4 files, +95/−9 |
| `test/code-sdk-windows-resolution-v085` | Tests: SDK release checks on Windows | 5 files, +272/−8 |
| `test/python-sdk-windows-coverage-v085` | Tests: fake-CLI suite on Windows | 4 files, +230/−12 |
| `test/policy-facade-windows-fixtures-v085` | Tests: pin the simulated platform | 1 file, +8/−2 |
| `test/release-tools-locale-portability-v085` | Tests: locale-independent expectation | 2 files, +29/−12 |
| `test/windows-observability-followup-v085` | Tests: WSL case and separator-agnostic paths | 2 files, +12/−4 |
| `test/srt-macos-host-path-join-v085` | Tests: mirror the implementation's `join()` | 1 file, +4/−1 |
| `fix/file-save-create-v085` | Fix: create-on-save for `POST /file/save` | 4 files, +171/−2 |
| `fix/git-process-long-workspace-path-v085` | Fix: long workspace paths beyond the child-process limit | 12 files, +348/−12 |
| `fix/permission-mode-live-read-v085` | Fix: read permission mode live instead of from the startup cache | 6 files, +287/−23 |
| `fix/sqlite-immediate-tx-retry-v085` | Fix: retry `SQLITE_BUSY` on immediate transactions | 6 files, +159/−15 |
| `docs/windows-ntfs-failure-signature-v085` | Docs: NTFS junction failure signature | 3 files, +13/−2 |

Aggregate: about 58 files and 1.9k added lines of Windows hardening, none of it upstream.

## Appendix B — Competitor sources

| ID | Source | Access | Note |
| --- | --- | --- | --- |
| `[E1]` | Claude Code CLI reference, `code.claude.com/docs/en/cli-reference` | 2026-12-10 | Fetched directly |
| `[E2]` | Codex CLI command reference (vendor developer docs) | 2026-12-10 | Fetched directly |
| `[E3]` | Gemini CLI reference, `docs/cli/cli-reference.md` | 2026-12-10 | Fetched from the public repository |
| `[E4]` | Gemini CLI headless mode, `docs/cli/headless.md` | 2026-12-10 | Fetched directly |
| `[E5]` | Claude Code hooks, `code.claude.com/docs/en/hooks` | 2026-12-10 | Fetched directly |
| `[E6]` | Claude Code subagents, `code.claude.com/docs/en/sub-agents` | 2026-12-10 | Fetched directly |
| `[E7]` | Claude Code memory, `code.claude.com/docs/en/memory` | 2026-12-10 | Fetched directly |
| `[E8]` | Codex subagents (vendor docs) | 2026-12-10 | Search summary only; not fetched directly — re-verify |
| `[E9]` | Gemini CLI ACP mode, `docs/cli/acp-mode.md` | 2026-12-10 | Fetched directly |
| `[E10]` | Claude Code context window, `code.claude.com/docs/en/context-window` | 2026-12-10 | Fetched directly |
| `[E11]` | Gemini CLI model routing, `docs/cli/model-routing.md` | 2026-12-10 | Fetched directly |
| `[E12]` | Gemini CLI configuration reference, `docs/reference/configuration.md` | 2026-12-10 | Fetched directly |

## Appendix C — Re-verification commands

Read-only, no account required, no network beyond the repository:

```bash
# Version anchors
node -p "require('./package.json').version"
node -p "require('./packages/tui/package.json').version"

# Three surfaces
node dist/cli.js exec --help
grep -n "output-schema" packages/tui/src/cli/contract.ts
grep -n "mcode/session/steer" packages/tui/src/acp/extensions.ts

# Event and exit contracts
grep -n "schemaVersion" packages/tui/src/headless/events.ts
grep -n "MINIMAX_CODE_EXEC_EXIT_CODES" -A 12 packages/tui/src/headless/exit-policy.ts

# Declared tests
node -p "Object.keys(require('./test/vitest-suites.json').suites)"

# Windows branch backlog
for b in $(git branch -r | grep v085); do printf '%s ' "$b"; git diff --shortstat HEAD...$b; done

# Release platform targets and worktree capability
grep -n "cliReleaseTargets" -A 2 scripts/lib/cli-release.mjs
grep -rn "createIsolatedWorktree" packages/tui/src packages/local-runtime-v2/src | head

# Stage 2 corrections (C1-C9)
node -e "const src=require('fs').readFileSync('third_party/pi-mono/packages/ai/src/models.generated.ts','utf8'); console.log(new Set([...src.matchAll(/^\s+provider: \"([a-z0-9-]+)\",$/gm)].map(m=>m[1])).size)"
grep -n "isGoalEnabled" packages/tui/src/acp/extensions.ts
grep -n "SEGMENT_COMPACTION_TIMEOUT" packages/harness/src/agent-host/compaction/context-compaction.ts
grep -n "retryable" packages/tui/src/headless/contract.ts | head -5
grep -n "supports Linux and macOS" scripts/verify-cli-release.mjs
grep -n "DEFAULT_LEASE_MS" packages/local-runtime-v2/src/service/turn-system/persistence/turn.repository.ts
```

Any claim in this document that the commands above do not reproduce should be treated as stale and
corrected in place rather than defended.
