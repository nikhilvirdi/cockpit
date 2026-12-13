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
