# Upstream v0.8.5 triage — issues and prepared branches

Baseline: upstream tag `v0.8.5` (`bafeb38`, package version `0.8.5`), compared against the fork's
previous base `main` at `3c21163` (package version `0.7.2`). Host for every measurement below:
Windows 11 x64 (build 26200), Node 26.13.1, pnpm 9.12.0, Windows PowerShell 5.1, no Developer
Mode (no unprivileged symlink privilege). Paths are repository-relative.

## Sync result

The fork carried no unique history. All 11 commits that `main` held beyond `v0.7.2` are already
part of upstream `v0.8.5`, so the synchronisation is a **fast-forward**, not a merge or a rebase:

- `origin/main` (`3c21163`) is a direct ancestor of `v0.8.5`, verified with
  `git merge-base --is-ancestor`.
- `v0.7.2..v0.8.5` adds two upstream sync commits (`009354d` = 0.8.0, `bafeb38` = 0.8.5) and
  repeats the 11 commits the fork already published through PRs #571, #579, #584 and #586.
- Consequence: no conflict resolution, no rewritten history, and no risk of dropping fork work.
  The 2351-file diff is entirely upstream content.

## Windows dogfood of the synced build

Built with `pnpm build` (7446 source files, exit 0) and exercised through `dist/cli.js`, which is
the `mcode` entry the package maps to.

| Check | Result |
| --- | --- |
| `mcode --version` | `0.8.5`, exit 0 |
| `mcode --help` | exit 0; `init`, `exec`, `acp`, `login`, `logout`, `update`, `telemetry`, `provider`, `plugin`, `mcp` |
| `mcode -v` | rejected (`unknown option '-v'`) with usage on stderr, exit 1 — `-V` is the version flag |
| `mcode exec` without an account | `mcode exec failed: Sign in to MiniMax to use Agent features. Run mcode login, then retry.`, exit 3 |
| Data-directory bootstrap | created `v2/sqlite/runtime-state.sqlite` (101 tables) and `bunny/data/bunny.sqlite` (17 tables) under an isolated `MINIMAX_DATA_DIR` |
| SQLite WAL | `PRAGMA journal_mode` = `wal` and `PRAGMA busy_timeout` = `5000` on both databases |
| Windows source preflight | passes with PowerShell on `PATH`; fails closed with `Windows could not verify the checkout volume (spawnSync powershell.exe ENOENT)` when it is not |
| npm package acceptance | green end to end: `npm install --global --prefix <temp>` of the 0.8.5 archive, `<temp>/mcode.cmd --version` returns `0.8.5`, native `better-sqlite3` opens a real database, then `test/smoke.test.mjs` + `test/byok.test.mjs` report 22 passed / 0 failed / 3 skipped. The final `EPERM` on temp cleanup is reported as a warning and does not fail the gate |
| Child-process working-directory limit | 258 characters work; **259 abort the process** with an unhandled `'error'` event, `Error: read ENOTCONN` (issue #617 reproduced) |

The 259-character measurement used `execFile('git', …, { cwd })`, the exact call shape of
`packages/local-runtime-v2/src/service/workspace/operations/git-process.ts`. It reproduces with
`NODE_OPTIONS` unset, so the result is not an artefact of a local preload.

Not run on this host: a signed-in `mcode exec` run or interactive TUI session (no account), and any
non-NTFS data volume (no FAT32/exFAT/network volume is attached, so the #619 startup guard could
not be exercised end to end).

## Issue triage

| Issue | State of the defect in `v0.8.5` | Evidence |
| --- | --- | --- |
| #615 — `test:release-tools` fails on a non-en-US Windows host | **still open, blocks the Windows profile** | `test/source-sync.test.mjs:1084` asserts `locale: 'en-US'`; `scripts/run-vitest-suite.mjs:23-25` pins only `LANG`/`LANGUAGE`/`LC_ALL`, which Windows ICU ignores. `pnpm verify --profile windows` fails on this de-DE host at `test:release-tools` with `locale: 'de-DE'` |
| #616 — TypeScript SDK Windows resolution never exercised | **still open** | `scripts/verify.mjs:63` gates `test:code-sdk` to `["darwin","linux"]`; `packages/code-sdk/test/project-bin.test.ts:115` writes an `@echo off` stub; `packages/code-sdk/test/release-check.test.ts:215` calls `spawnSync('npm', …)` |
| #617 — workspace path ≥259 characters aborts on Windows | **still open, reproduced** | no length guard at any entry point; `git-process.ts:69` spawns with `cwd: resolve(workspace)` and attaches no `error` listener to `child.stdout`/`child.stderr`, which turns the failed spawn into `read ENOTCONN` |
| #618 — npm package acceptance cannot run on Windows | **still open** | `scripts/verify-cli-release.mjs:14` throws for anything but `linux`/`darwin`; `scripts/verify.mjs:80` lists `test:release-package` as `['darwin','linux']`; `docs/installation.md` says Windows acceptance is not run |
| #619 — data dir on a volume without hard-link support | **fixed upstream**, user documentation still absent | `packages/local-runtime-v2/src/runtime.ts:180` calls `assertHardLinkPublicationSupported(dataDir)`; `packages/shared/src/hard-link-support.ts` raises `HARD_LINK_UNSUPPORTED` with the directory, the filesystem requirement and a remedy in the message. Neither `README.md`, `README_ZH.md` nor `docs/` mentions the requirement for the data directory |
| #620 — Python SDK process layer never runs on Windows | **still open** | `packages/code-sdk-python/tests/conftest.py:14-15` skips `fake_env` on `win32`; the fake CLI is `fake_mcode.py` with a POSIX shebang and `_cli.py:84` rejects a `.py` launcher on Windows; `.github/workflows/python-sdk.yml:27-30` keeps a `windows-latest` leg that skips those tests |
| #322 — Windows gates: 30 failures in four causes | **partly fixed** | cause D (NTFS preflight false negative) is gone: `scripts/check-windows-source-location.mjs:40-51` queries `Win32_LogicalDisk` through CIM instead of parsing `fsutil`. Causes A, B and C are still present, see the branch table |
| #607 — `POST /api/file/save` cannot create files | **still open** | `packages/local-runtime/src/files/api.ts:557-558` still routes save through the existence-requiring `resolveBodyPath`; `routeLocalFileApi` (`api.ts:276`) still has no caller outside its own test |
| #608 — landing path for the prepared branches | **process request, unchanged** | no code change is involved; the branches below are rebuilt on `v0.8.5`, so a cherry-pick is a one-commit operation |

### What `v0.8.5` already fixed from our backlog

Three prepared branches became unnecessary because upstream shipped the same fix, and several
adjacent themes were strengthened:

- Native exit codes through Windows PowerShell 5.1 wrappers — recorded in
  `third_party/pi-mono/MINIMAX_CHANGES.md` (2026-09-21 entry); `bash.ts:505,552` appends
  `exit $LASTEXITCODE`, and the ConstrainedLanguage path has dedicated regression tests.
- Bounding the post-edit diff — `edit-diff.ts:415-421` bounds by line count
  (`DIFF_MAX_EDIT_LENGTH = 2000`) and wall clock (`DIFF_TIMEOUT_MS`), returns an `omitted` reason,
  and `packages/tui/src/runtime/tool-preview.ts:42-48,120-131` renders it as a summary block.
  Upstream extended the prepared branch's bound from 1000 to 2000 and added `patchOmitted`.
- The NTFS source preflight rewrite (upstream #383) supersedes the non-elevated fallback.
- New in `v0.8.5`: `shell-encoding.ts` decodes native Windows ANSI output instead of assuming
  UTF-8; ACP write transactions use `IMMEDIATE` to avoid `database is locked`; SQLite sets
  `PRAGMA temp_store = MEMORY` when the system temporary directory is unwritable
  (`packages/local-runtime-v2/src/infra/db/client.ts:68`).
- A warm-scan symlink test we had prepared a gate for was deleted upstream together with the
  write-only session history index (`698a986`), so that branch no longer applies.

## Branch triage

Verdicts are against the current tree, not against the patch text: `superseded` when the behaviour
is already there, `needed` when the defect is still reproducible, `needed, changed` when the defect
remains but the fix has to move.

| Branch | Verdict | Evidence |
| --- | --- | --- |
| `fix/file-save-create` (#607) | needed | `api.ts:557-558` unchanged |
| `test/release-tools-locale-portability` (#615) | needed, blocks the profile | `test/source-sync.test.mjs:1084` |
| `test/code-sdk-windows-resolution` (#616) | needed | `verify.mjs:63`; the two Windows-broken tests are still in place |
| `fix/git-process-long-workspace-path` (#617) | needed, changed | no guard at any entry point; `run-acp-command.ts` was restructured upstream and had to be adapted by hand |
| `ci/windows-package-acceptance` (#618) | needed | `verify-cli-release.mjs:14`, `verify.mjs:80`, POSIX layout and launcher assumptions |
| `test/python-sdk-windows-coverage` (#620) | needed | `conftest.py:14-15`, `_cli.py:84`, `python-sdk.yml:27-30` |
| `fix/sqlite-immediate-tx-retry` (#282) | needed | `packages/local-runtime/src/persistence/db.ts:503-514` has no retry; `SQLITE_BUSY` handling exists only in `local-runtime-v2` |
| `fix/config-crash-consistent-write` | needed, rework | no `fsync` in `packages/config`; upstream added its own `writePrivateFileAtomicSync`, which the branch's helper now collides with |
| `fix/permission-mode-live-read` | needed | `permission-mode-flow.ts:102-108` prints the cached `modeValue`; `showStatus()` is synchronous |
| `test/windows-observability-followup` | needed | `wsl-attachment-paths.test.ts:150` still runs ungated on native Windows; `observability.test.ts:93,95,266` assume `/` separators |
| `test/srt-macos-host-path-join` (#322 A) | needed | `srt-macos.test.ts:197` hard-codes the POSIX literal while `srt-macos.ts:129` uses `join()` |
| `test/policy-facade-windows-fixtures` (#322 B) | needed, not sufficient | the `win32` trash probe is injected (`local-permission-facade.test.ts:114-116`), but 20 cases still fail on `v0.8.5` |
| `test/symlink-privilege-gated-skip` (#322 C) | needed | none of the four suites probes the symlink privilege |
| `docs/windows-ntfs-failure-signature` | needed, changed | the checkout/junction requirement is documented (`docs/installation.md:44`), the data-directory hard-link requirement is documented nowhere; the branch's `fsutil`/elevation wording is obsolete |
| `test/windows-wsl-path-portability` | folded | the single ungated case at `wsl-attachment-paths.test.ts:150` is exactly the `test/windows-observability-followup` hunk |
| `ci/windows-verify-coverage` | needed, blocked | `verify.mjs` still keeps `test:capabilities`, `test:policy` and `test:sandbox` out of the Windows profile; enabling `test:policy` requires a working policy-facade fix first |
| `fix/bound-edit-diff-cost` | superseded | `edit-diff.ts:415-421,448-461`, `edit.ts:360-379`, `tool-preview.ts:42-48,120-131`; tests and changelog entry present |
| `fix/windows-powershell-exit-code` | superseded | `MINIMAX_CHANGES.md` (2026-09-21) and `bash.ts:505,552` |
| `fix/windows-source-check-fallback` | superseded | `check-windows-source-location.mjs:40-71` uses CIM, not `fsutil` |
| `test/symlink-privilege-warm-scan` | superseded | the warm-scan symlink case was deleted by `698a986`; only an unused `symlink` import remains in `test/history-processing.test.ts:12` |
| `bench/capability-catalog-overhead` | out of scope | benchmark branch, unrelated to this triage |

Of the 21 branches, 4 are superseded by upstream, 1 is out of scope, 1 folds into a sibling and 1 is
blocked by another; the remaining 14 carry work that is still missing from `v0.8.5`.

## Rebased branches

Each branch was rebased onto `bafeb38` with `git rebase --onto bafeb38 origin/main`, kept as a
separate one- or two-commit branch, and checked with the focused suite that covers its change.

| Branch | New commit | Commits | Verification on Windows |
| --- | --- | --- | --- |
| `fix/file-save-create` | `7814f5a` | 2 | `file-api-save.test.ts` 3 passed / 2 skipped; without the fix 2 failed / 1 passed / 2 skipped |
| `test/release-tools-locale-portability` | `716cbf1` | 1 | `test:release-tools` 55 passed / 0 failed / 2 skipped; `pnpm verify --profile windows` **9 gates pass** |
| `test/code-sdk-windows-resolution` | `59a8cc3` | 3 | 30 passed / 2 skipped over the three touched files |
| `fix/git-process-long-workspace-path` | `fdcad36` | 2 | 10 passed over `test/windows-workspace-path.test.mjs` and the shared unit test; `pnpm typecheck` passes |
| `ci/windows-package-acceptance` | `ec37c5d` | 5 | `test/windows-contract.test.mjs` 8 passed; `pnpm verify --profile package --list` now lists `test:release-package` on win32; the acceptance itself passes (**22 passed / 0 failed / 3 skipped**, exit 0) including the `mcode.cmd --version` shim check |
| `test/python-sdk-windows-coverage` | `c0bd3af` | 1 | NOT RUN — no Python interpreter on this host |
| `fix/sqlite-immediate-tx-retry` | `fa0675a` | 2 | 3 passed |
| `fix/permission-mode-live-read` | `65f9397` | 2 | 386 passed over the flow test and `tui-app.test.ts` |
| `test/windows-observability-followup` | `afa8f35` | 2 | 26 passed / 12 skipped |
| `test/srt-macos-host-path-join` | `598a5aa` | 1 | 25 passed / 22 skipped |
| `test/policy-facade-windows-fixtures` | `7cd7c3c` | 1 | 189 passed / **20 failed** / 5 skipped — the rebase applies, the fix is not sufficient for the grown suite |
| `test/symlink-privilege-gated-skip` | `ebb2e46` | 1 | 202 passed / 11 skipped |
| `docs/windows-ntfs-failure-signature` | `57f76a0` | 1 | `check:source` passes (documentation only); the text still needs a revision, see below |

Not rebased:

- `fix/config-crash-consistent-write` — the rebase applies textually but leaves the tree
  inconsistent: upstream introduced `writePrivateFileAtomicSync` and `privateTemporaryPath`, so the
  branch's own helper and its test collide with the upstream ones. The remaining work is to add the
  missing `fsync` to the upstream helper and keep the read-path rewrites on top of it.
- `test/windows-wsl-path-portability` — folded into `test/windows-observability-followup`.
- `ci/windows-verify-coverage` — must not be applied before the policy-facade suite is green on
  win32, otherwise it turns the Windows profile red.

The rebased `docs/windows-ntfs-failure-signature` branch needs three text changes before it can
land: its "report from an elevated shell" sentence contradicts the current CIM preflight that
`docs/installation.md:44` describes, its example references the previous `@earendil-works` workspace
layout, and it still does not document the `MINIMAX_DATA_DIR` hard-link requirement that #619's
resolution left open.

## Publication status

Publication stays `waiting_go` for the account owner: no issue, comment or pull request was posted.

The push itself is blocked in this environment. The GitHub CLI token carries the scopes `gist`,
`read:org` and `repo` only, and `v0.8.5` changes `.github/workflows/`, so every push that carries
the sync is refused:

```text
refusing to allow an OAuth App to create or update workflow `.github/workflows/cli-release.yml`
without `workflow` scope
```

That applies to a rebased branch and to a fresh branch name alike, because the new ref would
introduce the same workflow content. Unblocking needs one of:

- `gh auth refresh -s workflow` (interactive account flow), or
- a personal access token with the `workflow` scope, used for the push.

Nothing was force-pushed. The original branches still point at their `v0.7.2` commits, so the
commits referenced from #322, #607 and #608 keep resolving, and the rebased work exists as separate
local refs plus the bundle `mxenpc3-v085-branches.bundle` (`bafeb38..` — fetching upstream tag
`v0.8.5` provides the base).

## Addendum: fork main fast-forwarded to `40d3c79`, rebases moved on top

After this triage was written, the account owner fast-forwarded the fork's `main` from `bafeb382`
to `40d3c79` (upstream `#654` retire legacy OSS updater, `#655` README refresh, `#657` technical
report). Every branch listed above was rebased again onto `40d3c79b` and pushed under a new
`*-v085` name, because the original remote branches hold the `v0.7.2` history and a push there
would be non-fast-forward. No branch touched `.github/workflows/` (the push token has no
`workflow` scope; `main` already carries the upstream workflows, so nothing is lost).

Adaptations forced by `#654` and `#655`, both reviewed against the upstream commits:

- `ci/windows-package-acceptance-v085`: upstream `#654` removed the legacy update service and with
  it the managed-update leg of `test/windows-contract.test.mjs`. The rebase keeps the branch's
  three acceptance tests (cmd.exe refusal guard, spaces-path launcher, npm entry-point resolution)
  plus the `temporaryRoots` cleanup pattern, and does not reintroduce the retired
  `McodeUpdateService`. The five commits otherwise apply unchanged.
- `test/python-sdk-windows-coverage-v085`: the `.github/workflows/python-sdk.yml` hunk (matrix
  comment, pinned `setup-node` step for the Windows leg) is withheld from the branch and recorded
  in its commit message; the suite then runs on the runner's preinstalled Node. Withholding is
  mechanical: the rest of the commit applies unchanged.
- `docs/windows-ntfs-failure-signature-v085`: `#655` rewrote both READMEs, so the one-sentence
  pointer now lives in the new "Build from source" paragraphs (`README.md`, `README_ZH.md`);
  `docs/installation.md` applied unchanged. The text-revision notes from the section above still
  stand.

Unchanged from the table above and still open on `40d3c79b`: `fix/config-crash-consistent-write`
(needs rework on top of upstream `writePrivateFileAtomicSync`), `test/policy-facade-windows-fixtures`
(rebased, suite still 20 cases red), and `ci/windows-verify-coverage` (stays blocked). The
`superseded`/`folded` verdicts are unaffected by `#654`/`#655`.

Publication status is still `waiting_go`: no issue, comment or pull request was posted.
