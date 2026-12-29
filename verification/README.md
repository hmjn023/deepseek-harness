# Verification

English | [中文](README.zh.md)

From the repository root on Node 24, use `pnpm run verify:list` to inspect registered suites and `pnpm run verify` to run their Vitest suites and available TLA-ts models. Mutation testing is opt-in. Run `pnpm run verify:self` to check the workflow itself.

## Run affected tests

On this fork, [PR verification](../.github/workflows/fork-pr.yml) checks changed lines for whitespace errors, plans affected tests and runs verification or issue policy tests when selected. The plan is available for seven days. To run unit and Web tests and type checking, select **Actions → Fork PR → Run workflow** and choose the branch. Python changes also run the keyless SDK tests. Use **CI Python** for the runtime build and **Release (dsh)** or **Release (vendor)** for package checks.

```sh
pnpm run verify:diff --list
pnpm run verify:diff
pnpm run verify:diff HEAD~1 --lane web --list
pnpm run verify:diff --path apps/web/tests/composer-shortcuts.e2e.ts --built
```

Use `pnpm run verify:diff origin/master --profile pr --list` to preview the PR selection. For source edits, the plan keeps the changed packages’ unit tests and samples consumers up to 80 unit files and six Web files. The Web sample prioritizes startup and composer shortcuts when affected. Direct test edits and their dependencies can exceed these targets. The plan records deferred counts. Shared build configuration, lockfiles, Typert and removed sources keep the full affected selection. Root Git ignore rules and documentation translation records do not trigger product tests. Issue management changes run the policy tests.

Run `pnpm run verify:diff --profile full` to check the complete unit and Web inventories plus verification and issue policy tests. Manual Fork PR runs use this profile. Web jobs check types after building. Unit-only changes run type checking in parallel without bundling.

The default scope covers unit and Web tests affected by tracked and untracked changes since HEAD. Workflow edits also run `verify:self`. A positional Git ref changes the starting commit. Repeated `--path` arguments replace Git discovery. Preview the JSON plan with `--list` before running a broad change. Repeat `--lane` to restrict the selection. The extra lanes `expected`, `snapshot` and `e2e` each run in full when requested. Use `verify:changed` separately for registered suites and models.

Unit selection follows workspace consumers, test dependencies and script imports. The unit inventory applies the exclusions common to both Vitest projects on the current platform. A selected file missing from the test report still fails verification. Web selection follows test imports, fixture references and references to optional bundles. Dynamic lookups can escape static analysis. Changes to shared runtime code, deleted Web inputs or unclassified inputs can select every Web file. The runner preserves isolated Web projects and slices. It uses replay mode and one Web worker by default. Set `--workers N` to override Vitest parallelism. The runner prepares local artifacts for Web and integration tests, or the native addon for unit tests. Use `--built` only with current outputs.

The [master record](baselines/432f09ce4b1e2da2c51a6e1c567bf2046d992018.json) stores failure names after retries. The runner checks the complete source tree of the ancestor at `origin/master`, Node and Vitest versions, OS and architecture. Use `--baseline <ref>` to select another ancestor explicitly. Missing or incompatible history leaves failures unmatched. Each run writes a plan and results to `.mutator/verification/diff/run-*/summary.json`. Matches use the lane, file, suite or test kind and full name. A match does not establish a common cause. All failures retain a nonzero exit status. Unselected tests have no new verdict.

## Add a target

```sh
pnpm run verify:init packages/util/deque
pnpm run verify:baseline deque --sample 20
pnpm run verify deque
pnpm run verify:compare deque
pnpm run verify:report
```

The initializer needs an existing package with source and unit tests. It writes one JSON file under [targets](targets), without overwriting an existing file. Pass an optional name after the package path to avoid collisions. Narrow the globs before measuring. Each must match. Keep the source set stable when adding tests. For a feature spanning packages, include each package's sources and suites in one target.

The [shared Vitest configuration](vitest.config.ts) uses the root plugins, aliases and setup files with fork workers. Suites with custom project settings or browser fixtures need separate review. Write independent expectations in the package's tests. Files matching `*.oracle.spec.ts`, `*.oracle.host.spec.ts`, `*.oracle.client.spec.ts` or `*.oracle.spec.tsx` in the selected suite also run via `verify:oracle`. Models under `verification/models/<target>.tla.ts` or `<target>-*.tla.ts` run automatically. The runner never invents a specification.

| Command after `pnpm run` | Effect |
|---|---|
| `verify:test inbox` | Run the selected Vitest files |
| `verify:oracle session` | Run just the oracle files, including their regression tests |
| `verify:model all` | Check every registered model |
| `verify:changed HEAD --list` | Preview suites affected by tracked and untracked changes since a Git ref |
| `verify:changed HEAD` | Run those suites and their models |
| `verify:mutate session` | Run mutator on all five source files, forwarding extra CLI flags |

Change selection follows local package dependencies including test dependencies. Shared tooling changes select all targets. Explicitly include cross-package fixtures outside that graph in the target. Set `ORACLE_SEED` to override the configured seed. The original `verify:inbox` and `verify:session` commands and their suffixes remain aliases.

## Compare tests

`verify:baseline` measures all Inbox candidates or the [115 pinned Session IDs](targets/session.sample.json). Use `--full` for all candidates, or `--sample N` to choose N eligible IDs in sorted order after a planning run. Samples are deterministic and carry no statistical guarantee. Review the source paths and sample size first. The sampler may run a few mutants during planning. To replace the local baseline explicitly, add `--replace`.

`verify:compare` reuses the baseline selection. A changed source, seed, tool version or mutant identity invalidates the comparison. A lost detection exits nonzero even if the total score rises. An incomplete selection fails. Review survivor details before deciding that a mutant is equivalent. Both commands accept `--from path/to/mutation.json` for an existing mutator report with matching source content. Imported reports cannot establish the original seed or test file hashes.

`verify:report` writes the local index to `.mutator/verification/index.md`. Each target has a Markdown report, a JSON comparison and run directories. Baseline and comparison runs use the mutator API and save compact `summary.json` files without repeated per-mutant coverage lists. Use `verify:mutate` for the full CLI report. Keep a copy outside this ignored directory before clearing the cache. Raw `verify:mutate` runs do not replace comparisons.

## Compare Typert generators

The [Typert oracle](typert-runtime.oracle.mjs) executes generated JavaScript. Use only trusted local snapshots covering all current publishers. The first command after directory creation compares the type model and emitted files. The Vitest command checks acceptance, parsed values and binary transfers, and records diagnostics and JSON key order separately in `runtime.json`. See `bytes.json` for binary results.

```sh
dir=$(mktemp -d)
node --import tsx/esm scripts/verify-typert-parity.ts --base tsgo --against tsrs --out "$dir"
DSH_TYPERT_NATIVE_ONLY=1 DSH_TYPERT_SNAPSHOTS="$dir" \
  DSH_VERIFY_TESTS='["verification/typert-runtime.oracle.mjs"]' \
  pnpm exec vitest run --config verification/vitest.config.ts --maxWorkers=1
```

## Inbox

Run `pnpm run verify:inbox` from the repository root with Node 24 and workspace dependencies installed. The [focused Vitest suite](targets/inbox.json) runs first. The [oracle](../packages/core/agent-loop/tests/oracles/inbox.oracle.spec.ts) compares batches, queues and pending work after each operation with a two-array model. It uses fresh message IDs and in-memory Sessions. Set `ORACLE_SEED` to replay a generated campaign.

The [TLA-ts model](models/inbox.tla.ts) tracks one message through claim, return, interruption, recovery, step start, cancellation and fork. It checks queue uniqueness, claim exclusivity, accounting and terminal states. It treats successful cancellation and turn closure as one action. Ordering across multiple messages and the actual Session implementation are tested in Vitest.

Run `pnpm run verify:inbox:mutate` separately to mutate only [inbox.ts](../packages/core/agent-loop/src/inbox.ts). The score measures runtime tests, with mutant type checking disabled. The report is in `.mutator/report/mutation.json`. Compare the same mutant IDs and suite scope across runs. A survivor may be equivalent or covered elsewhere in the repository.

## Session replay

Run `pnpm run verify:session` for the [focused suites](targets/session.json) and the [TLA-ts model](models/session.tla.ts). Set `ORACLE_SEED` to replay the generated histories. The [oracle](../packages/session/session-projection/tests/oracles/session.oracle.spec.ts) checks a memory log and two isolated disk stores against the same ordered events and range. It flushes both batches, remounts JSONL and SQLite, checks the first write-handle read and the read-only projection, then replays each decoded log through the memory provider using checkpoint rows from the prefix. It checks which events the reducer applied. It does not exercise checkpoint file I/O or recovery from torn writes.

The model bounds the durable log at three events. It checks the replay cursor and count under checkpoint replacement, incompatible versions and future cursors. It assumes one writer and a stable log during replay.

Run `pnpm run verify:session:mutate` separately for all five source files or pass repeated `--only <id>` arguments for a fixed sample. Mutation reports include unselected entries. Compare only the requested IDs. The focused suites do not measure repository-wide coverage.

## Prioritize packages

Run `pnpm run verify:rank` from the Git workspace. It writes the full pnpm inventory to `.mutator/verification/ranking.md` and `ranking.json`. The shortlist shows unregistered packages that match the initializer's conventions. Review the proposed source and test scope before measuring.

The static score allocates 50 points to branch count, 30 to direct consumers (dependencies, optional and peer dependencies), and 20 to sparse tests. The first two use log(1 + count) divided by the workspace maximum on the same scale. The last uses branches / (branches + 5 × test calls), or zero without branches. These weights are heuristics. Scores can change when other packages change.

The scanner reads tracked and non-ignored untracked JS/TS. It counts conditionals, loops, case clauses, catches and logical operators in src, and local it/test calls in spec/test files. Parameterized declarations count once. External integration tests, custom wrappers and non-JS implementations can leave gaps. Entries without eligible source stay visible without a score. The suggested file is the most branch-heavy file outside registered targets.

Current local results for the standard `verify:init` package scope add up to 10 priority points. The adjustment is `10 × (Survived + NoCoverage) / max(20, scored mutants)`. This limits the influence of small samples. Unmeasured packages and imported, stale or partial results add zero. The report shows both static and adjusted ranks.

## Measure the highest priorities

```sh
pnpm run verify:batch --list
pnpm run verify:batch --top 10 --sample 50
```

Use `--list` to preview the selection. The batch refreshes the ranking, excludes `vendor/` and unscored entries, then fixes the current top N for the run. The defaults are 10 packages and 50 mutants per package. It registers eligible new targets under [targets](targets) and refreshes the ranking again after measurement.

The batch reuses a matching, current baseline of the requested sample size. Unsupported packages and incompatible baselines fail in place. Lower ranks never fill their slots. Review the selection before adding `--replace` to remeasure and overwrite the selected baselines.

Use `--next` to skip packages with a fresh measurement before selecting the top N. The local `.mutator/verification/batch.json` records the selection, status, and final ranks.

## Decorated sources

The verification config runs mutation instrumentation on TypeScript before the decorator plugin emits JavaScript. Emitted class helpers can change the mutant IDs and make covered methods appear unreachable. Older results and external imports with selected mutants in decorated files lack this ordering guarantee. Ranking marks them stale. Refresh them with a new local baseline before comparing tests.
