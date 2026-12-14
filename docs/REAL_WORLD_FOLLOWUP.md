# Real-world analysis follow-up

## Native analyzer coverage diagnosis

The stress report correctly described a misleading screen. The API already returned `failed` for SQLAlchemy and full Guava, and `partial` for Go in Prometheus. The screen hid that information in collapsed coverage details and could show a normal-looking folder inventory and zero relationships.

| Case | Evidence before changes | Diagnosis |
|---|---|---|
| SQLAlchemy | The recorded warm Docker event was `oom`, followed by exit 137 at the 1 GiB limit. A 3 GiB retry hit its 135 s deadline. The pinned Python `lib` fixture resolved its internal imports and reproduced a false `complete` result of 3/3 with an unresolved import. | The full analysis exceeded available resources. A `lib` layout alone does not explain it. The adapter retains a parsed tree, token list and Jedi script per file and returns one result after semantic traversal. The host counted the parsed file list without deducting unresolved imports. |
| Guava | Both full runs hit the 45 s host deadline. The Java module fixture resolved a relationship across Maven modules and reported an unresolved classpath import in one of two files. | Multi-module discovery works on the fixture. The host discards incomplete native output at its deadline. The Java analyzer also records every parsed unit before its 32 s internal budget check and lacks a per-file marker for units skipped when that budget expires. |
| Prometheus | Go emitted 1,088 project package edges with 15/784 files previously counted as analyzed. Offline `go list` reported dependency errors for 106 of 122 local packages. A two-package fixture loaded an internal package edge but marked the importing package ill-typed after failing to load its unavailable module. | Offline package loading can identify local imports without completing type checking. The package-level result can mark all files in an ill-typed package unverified. Matching import pairs does not validate type coverage. |

No analyzer network, source-write, or resource permissions were needed to reproduce these cases.

### Changes and verification

The browser shows verified counts and the leading skip reasons before the details are opened. It calls out analyzer failures and zero edges with at least 20 eligible files. The server separates exclusions from eligible skips, counts known unresolved import or compiler diagnostics against verification, and keeps independently supported edges. Java marks units skipped at its internal deadline. Older Java results that report a symbol budget without naming checked files are treated conservatively. Exit 137 now explains a possible memory-limit kill without claiming an OOM from the exit code alone. Existing snapshots keep their original analyzed counts and label them accordingly.

| Pinned native rerun | Before, reported as analyzed | After, verified / eligible | Excluded / skipped | Edge result after |
|---|---:|---:|---:|---|
| SQLAlchemy Python | 0/680, failed | 0/680, failed | 0/680 | 0 edges. The unchanged-limit rerun returned an execution failure. |
| Guava Java | 0/3,207, failed | 0/3,207, failed | 0/3,207 | 0 edges. The unchanged-limit rerun timed out. |
| Prometheus Go | 15/784, partial | 15/784, partial | 0/769 | 1,098 file and call edges, including partial package evidence. 233 skipped files have unresolved symbols and 536 are otherwise unverified. |

The offline fixture results were Python 3/3 complete to 2/3 partial, Java 1/2 partial to 1/2 partial, and Go 1/2 partial to 1/2 partial. Java and Go now attach a specific unresolved-symbol reason to the fixture skips. The fixture file dependency counts remain two, one, and one respectively. A Java protocol fixture verifies that a queued unit does not become verified simply because it was parsed. The browser tests cover a failure with 20 eligible files and a separate 20-file language with verification but no edges.

The six golden repositories retained their file, dependency, call, and reference counts. Stricter coverage exposes previously hidden gaps. For example, ItsDangerous changes from 15/15 analyzed to 7/15 verified, with eight files containing unresolved imports. The C side of inih has verified source relationships under fallback settings but zero fully verified files, so its file coverage now says failed.

The throughput and dependency availability problems remain open. Increasing memory or time did not recover SQLAlchemy in the stress run. Guava already checks a deadline inside Java, and preserving useful work across host termination requires an explicit bounded partial-result contract. An operator-provisioned read-only Go cache could resolve more Prometheus packages without network access during analysis, at the cost of new dependency provenance and cache maintenance. Neither option was applied in this change.

## TypeScript workspace alias diagnosis

I reproduced the original comparison at NestJS `f4ec6fd9ff3881a2d8cc724b1c99de6be27048d3`. Madge 8.0.0 ran from the checkout with its root `tsconfig.json`, the same `packages` and `integration` scope, Cockpit-selected TypeScript endpoints, and `*.spec.ts` consumers excluded. Madge found 3,396 pairs. Cockpit found 2,964, all shared. Run Madge with the checkout as the working directory because this determines how it interprets the root config's relative aliases.

The old file-edge resolver reads only the importing file's selected config. A trace for each missed pair found a source import or re-export that resolves to Madge's target using the explicit root `paths` declaration and does not resolve under the selected config. All seven alias families match package names in the checkout. For example, `http-adapter.ts` imports `@nestjs/common` and `@nestjs/common/internal`. Its selected `packages/core/tsconfig.build.json` inherits from `packages/tsconfig.build.json`, which does not carry the root alias rules. The `@nestjs/common` package points at generated `index.js`, absent from the clean checkout, while the root alias points to that package's TypeScript source.

| Root `paths` pattern | Missing pairs |
|---|---:|
| `@nestjs/common` | 190 |
| `@nestjs/common/*` | 165 |
| `@nestjs/core/*` | 41 |
| `@nestjs/core` | 22 |
| `@nestjs/websockets/*` | 4 |
| `@nestjs/microservices` | 3 |
| `@nestjs/platform-express` | 2 |
| `@nestjs/websockets` | 2 |
| `@nestjs/platform-node` | 1 |
| `@nestjs/microservices/*` | 1 |
| `@nestjs/platform-socket.io` | 1 |
| **Total** | **432** |

The overlapping characteristics below describe the same pairs. They are not extra misses.

| Characteristic | Pairs | Interpretation |
|---|---:|---|
| Selected package build config with a different `extends` chain | 429 | The build configs extend `packages/tsconfig.build.json`. That chain does not inherit the root workspace aliases. |
| Standalone integration config | 3 | The selected integration config lacks the particular root mapping. |
| Exact workspace package name | 221 | The root exact mappings lead to workspace barrels. |
| Wildcard workspace subpath | 211 | The root mappings replace the package prefix with a local source path. |
| Target is an `index.ts` or `index.tsx` barrel | 221 | A destination shape, with no independent barrel-resolution failure. |
| `.js` specifier reaches a `.ts` target | 5 | These also need a wildcard alias. The existing extension substitution works after applying the alias. |
| Only explicitly type-only import or export sites | 123 | Valid source dependency edges. They would overstate runtime dependency counts. |
| Other sites | 309 | Includes runtime-capable imports and imports containing both kinds of bindings. |
| Missing because of `baseUrl` | 0 | The root config does not define it. |
| Missing because a declared `extends` chain was ignored | 0 | The chain in the selected configs does not include the root config. Applying root aliases across these projects is a fallback. |

Madge's root-config scope supplies plausible local source targets for all 432 pairs. It overstates what can be established from each selected subproject config. A runtime or compiler-resolution claim for all 432 would therefore be too strong. Cockpit can retain these inferred file dependencies without claiming a runtime binding or upgrading their provenance.

### Changes and verification

The file resolver tries explicit root aliases for an otherwise unresolved specifier and records the root configuration as evidence. The inferred target must be selected project source. A matching local alias, a different compiler binding, or an explicit config prevents the fallback. Bare `baseUrl` lookup stays local, and this change does not alter compiler call resolution. The minimal monorepo fixture covers a barrel, a `.js` subpath to `.ts`, a type-only re-export, and a matching local override that stays unresolved.

| Comparison with Madge 8.0.0 | Before | After |
|---|---:|---:|
| Reference pairs | 3,396 | 3,396 |
| Resolved pairs shared with Madge | 2,964 (87.3%) | 2,964 (87.3%) |
| Heuristic pairs shared with Madge | 0 | 432 |
| Pairs only in Madge after both Cockpit resolutions | 432 | 0 |
| Pairs only in Cockpit | 0 | 0 |

All 432 recovered pairs are heuristic file edges. Madge uses the same root aliases and does not independently verify them. The six golden repositories retained their existing file, dependency, call, and reference counts.

## Golden corpus coverage diagnosis

The original checker asserted repository-wide file, dependency and call counts plus reference pair agreement. It printed coverage without asserting it. I replayed the six real corpus results through that checker with two injected reporting regressions. The Go row for chi fell from 36/91 verified to 0/91, and the C row for inih fell from 17 reported edges to zero. Graph totals and reference pairs were preserved in the replay. Neither language regression triggered the original assertions.

### Changes and verification

The checker now requires the expected language rows and eligible file counts, the minimum verified share, and a nonzero dependency or call edge count for every eligible language. It rejects inconsistent coverage totals and analyzer failure codes. A deliberately excluded language can have zero eligible files. The two pinned zero-verification cases require their known skip reason and still require edges. The normal check uses the same six repositories.

| Repository | Language | Minimum verified / eligible | Observed edges |
|---|---|---:|---:|
| p-limit | JavaScript | 2/4 | 37 |
| p-limit | TypeScript | 0/1, unresolved symbols | 1 |
| ufo | JavaScript | 0/0, excluded | 0 |
| ufo | TypeScript | 7/7 | 116 |
| chi | Go | 36/91 | 133 |
| ItsDangerous | Python | 7/15 | 74 |
| JSON-java | Java | 61/86 | 1,959 |
| inih | C | 0/10, missing compile commands | 17 |
| inih | C++ | 1/4 | 18 |

The original replay exited successfully. With the new checks, the same replay exited with failure and reported both `go verified 0/91 files, below 36/91` and `c returned zero dependency and call edges`. The clean corpus passed. The existing golden file, dependency, call, and reference expectations stayed the same across every change, so there is no graph baseline update.
