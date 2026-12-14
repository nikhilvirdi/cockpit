# Real-world browser stress test

13 December 2026, India Standard Time. Observation pass on `810d47f`. Starting `git status --short --branch` was `## main...origin/main [ahead 16]`, with a clean working tree. Product code, application limits and the existing analyzer image were left intact. SQLAlchemy has one separately marked workaround run with process-local analyzer overrides.

## Results at a glance

Times are cold and warm seconds from the browser action to a settled result. Peak memory is Node RSS, analyzer Docker memory, and Chromium renderer working set in MiB. R/H means resolved/heuristic. Unresolved sites are reported separately and excluded from the edge totals.

| Repository | Tested commit | Supported files | Time (s) | Peak MiB, cold / warm | Coverage | File edges R/H | Call edges R/H | Limits hit | Verdict | After |
|---|---|---:|---:|---|---|---:|---:|---|---|---|
| nestjs/nest | `f4ec6fd9ff3881a2d8cc724b1c99de6be27048d3` | 2,390 | 51.12 / 51.34 | 1,565 / none / 495<br>1,485 / none / 580 | Stable JS/TS complete, functions partial | 5,773/1 | 11,008/923 | Snapshot 32 MiB | Useful view and queries. Internal aliases missing and export blocked. | GitHub settled in 55.51 / 58.51 s. TypeScript verified 1,036 of 2,218 eligible. File edges 5,773/851, call edges 11,008/923. Exported and re-imported 29.09 MiB offline. |
| sqlalchemy/sqlalchemy | `c3c8a1f40d787ae9e693de7130454f491589daf9` | 681 | 52.98 / 42.51 | 124 / 1,024 / 190<br>99 / 1,024 / 208 | Stable Python failed | 0/0 | 0/0 | Native time and memory | Directory inventory only. No Python dependency graph. | GitHub HEAD changed. The pinned folder settled in 44.73 / 45.86 s with 0 of 680 verified and zero edges. Both displayed explicit Python failure. |
| prometheus/prometheus | `d1b193ef81573662daefb7d03f52f08eb9f25d11` | 1,056 | 97.99 / 93.05 | 532 / 589 / 161<br>538 / 614 / 170 | Stable Go partial, JS/TS complete, Python failed | 1,701/0 | 931/16 | Overview 90 nodes and 260 edges | Offline import pairs agree. Blank default and very low verified Go coverage. | GitHub settled in 50.39 / 47.64 s and drew 134 nodes and 328 edges both times. Go verified 15 of 784. File and call edge counts match. |
| google/guava | `c4f943ce26a7e84c3c37ddbe2e76116f88305541` | 3,209 | 67.65 / 72.46 | 243 / 735 / 206<br>248 / 720 / 252 | Experimental Java failed, Stable JS complete | 0/0 | 0/0 | Native time | Full Java graph unavailable under the default deadline. | Pinned GitHub cold settled in 50.44 s with 0 of 3,207 Java files verified. Warm stream failed at 104.47 s and retained the previous graph. |
| curl/curl | `b7510ab5051a901ee2797db102a230d8955ba19b` | 1,174 | 99.38 / 94.84 | 169 / 224 / 228<br>199 / 212 / 252 | Experimental C and C++ partial, Stable Python failed | 1,913/0 | 0/0 | Python native time, Git entry cap approached | Useful include evidence, no call graph, and weak setup guidance. | GitHub settled in 107.09 / 92.78 s with identical edge counts. In paired folder uploads the CMake database raised verified C files from 174 to 304 and resolved calls from 0 to 4,550. |

## Test setup

- Windows 11 Home Single Language, build 26300. Intel Core i5-13420H, 8 cores and 12 logical processors. RAM 16,786,780,160 bytes (15.63 GiB). Docker Desktop Linux engine 29.9.3 was running with 12 CPUs and 8,131,907,584 bytes (7.57 GiB) of memory. The pinned analyzer was `cockpit-direct:overview` at `sha256:91de1580e95646eca0b5717cc88b6df773607e55431f66ca8181c40b89d0106a`. Each default native container had 2 CPUs, 1,024 MiB of memory with no extra swap, and a 45 s deadline. The app used Node 24.19.0, Git 2.55.0.windows.3 and headless Chromium 156.0.8078.4 with a 1550 by 1000 viewport.
- Tested the built application through Playwright and a loopback server. Each repository had a fresh server, browser and page for cold, followed by a repeat in the same session for warm. This leaves OS and Docker caches intact. I made a separate shallow clone before UI analysis, used `git ls-files -z` with Cockpit's source extension and declaration-file rules, and used `git ls-tree -rlz HEAD` for tracked bytes. GitHub analysis reacquires the repository. The reference and source checks use the SHA recorded in the checkout. The folder input was driven through Chromium's directory-upload chooser.
- The UI combines clone and analysis progress. A scratch-only observer timed acquisition, analysis and excerpt retention around the existing functions. The browser measured the request and body, and sampled ELK worker round-trip and first Cytoscape draw when available. A settled capped or failed result is timed even when there is no usable dependency canvas. I sampled Node RSS about every 200 ms, Chromium renderer working set and JS heap about every 400 ms, and Docker memory via `docker stats`. These are sampled peaks. The renderer metric excludes separate GPU and browser services, and Docker stats differs from the cgroup high-water mark used in the earlier report.
- Evidence checks use a deterministic shuffle seeded by the first eight commit hex characters, sampling five file edges and five call edges where possible. I opened each sampled inspector and compared the location, stored text where present, and target to the pinned source. Excerpt totals compare distinct candidate ranges with the checkout. Empty or unavailable ranges are separate from nonempty ranges omitted by the aggregate budget. Text volumes are UTF-16 code units. The graph edge count excludes module-initialization calls and unresolved or ambiguous diagnostic sites.
- Chrome font requests were intercepted with an empty stylesheet for repeatable screenshots. Snapshots were re-imported through the file picker with the analysis API blocked. Screenshots were captured as local JPEGs. Their sizes are recorded below. This commit contains only the requested report.

## nestjs/nest

The shallow checkout took 9.88 s. Git counted 2,830 tracked entries, 10,510,785 expanded bytes and a 2,661,903-byte pack plus index. Supported files were 2,379 TypeScript and 11 JavaScript. The observed GitHub commit matched the checkout. No ingestion limit was reached.

- **Cold and warm.** GitHub took 51.12 and 51.34 s. Clone took 4.11 and 5.00 s. Analysis took 43.95 and 44.43 s. Excerpt retention took 129 and 121 ms. Node peaked at 1,565 and 1,485 MiB, and the renderer at 495 and 580 MiB (130 and 204 MiB JS heap). Docker did not run.
- **Capture workaround.** Chromium evicted the response body from its inspection cache while the app displayed the graph. Before isolating that as a harness error, I also tried two local-folder runs. Both displayed the same four-node overview, in 52.77 and 60.45 s. Node peaks were 1,692 and 1,752 MiB, and renderer peaks 762 and 866 MiB. Another GitHub run used a scratch response observer. It took 48.30 s and measured an 86,601,923-byte response, 146 ms worker layout and 82 ms from worker reply to draw. Response headers arrived at 46.46 s and the body at 47.10 s. The initial cold and warm capture missed their render split.
- **Coverage and trust.** TypeScript Stable, complete, 2,218 of 2,379 analyzed and 161 excluded. JavaScript Stable, complete, 6 of 11 analyzed and 5 excluded. The coverage label allows configured exclusions. Functions were partial, with 28,599 callables and 1,314 resolved plus 531 heuristic module-initialization calls outside the edge counts. There were 1,046 unresolved import sites, 73,251 unresolved call sites and 10,127 ambiguous calls. The top unresolved call reason was possible runtime dispatch (44,039). Cockpit reported 948 third-party sites, led by `rxjs` (274), `supertest` (162) and `@nestjs/graphql` (56). The Fastify adapter inspector showed `@fastify/cors`, `light-my-request`, `path-to-regexp`, `@fastify/middie`, `fast-querystring`, `find-my-way`, `@fastify/multipart`, `@fastify/static` and `@fastify/view`.
- **Overview.** Four top-level nodes, `integration`, `packages`, `sample` and `tools`. One aggregate edge from integration to packages had weight 1,184. It is a readable first map, although it gives little indication of how much is hidden inside each folder. Expanding `packages` (1,081 indexed files) produced 14 nodes and 27 edges, below both caps. The expansion worker duration was missed. The default screenshot was 66,628 bytes and coverage was 111,883 bytes.
- **Start here and queries.** `packages/common/index.ts` led fan-in (723), followed by the testing barrel (235), a shared loopback helper (121) and the core barrel (112). The ordering is plausible, with missing aliases lowering some counts. Zero entry points fits the narrow manifest rule for a library with generated JavaScript entry names, but it omits runnable samples. There were 17 cycle groups, largest 67 files. Barrel re-exports make that size plausible. From `integration/scopes/src/circular-hello/guards/request-scoped.guard.ts` to `packages/common/pipes/file/interfaces/index.ts`, the UI found three five-hop alternatives. The first rendered 11 nodes and 5 resolved edges. Its first hop had locations and no excerpt. Impact on the common barrel showed 723, 775, 792 and 864 dependents at depths 1, 2, 3 and All. Every depth used the directory list because the graph exceeded its limits. `Test.createTestingModule` had 550 resolved callers. Its 90-node, 89-edge canvas was hard to scan. The inspector count was useful.
- **Reference.** Madge 8.0.0 used the real root `tsconfig.json` over `packages` and `integration`. Within Cockpit's analyzed TypeScript endpoints, Madge found 5,740 pairs and Cockpit 5,256, all shared, leaving 484 Madge-only. Keeping the same endpoints and removing `*.spec.ts` sources gave 3,396 versus 2,964, all shared, leaving 432 Madge-only (87.3% recall against Madge). Remaining disagreements concentrate on aliases such as `@nestjs/common`, `@nestjs/common/internal` and `@nestjs/platform-node`. I confirmed the import in `packages/core/adapters/http-adapter.ts` and the root mapping to `packages/common/index.ts`, which Cockpit missed. The nested core build extends a config without those aliases and the package manifest points at generated `index.js`. Cockpit's closest-project selection and the clean checkout explain why root-config Madge sees edges Cockpit misses. This comparison excludes samples, JS files, unselected endpoints and calls. Neither run installed NestJS dependencies.
- **Snapshot.** Clicking export produced no download. The normalized response exceeded the 32 MiB guard the exporter applies before creating a file. The harness captured the failed download wait and missed the export dialog message. No file or offline retest was possible for this result. There were 158,045 unique candidate ranges. The 2,928 stored excerpts used 524,214 bytes as a JSON map. The aggregate budget omitted 155,117 nonempty ranges (37,056,145 units). The per-range limit shortened 205 retained ranges (319,993 units removed). No retained-text mismatch was found.

All ten sampled edges opened in the UI and their relationships and location starts agreed with the checkout. Several showed a location only.

| Kind | Evidence checked against checkout |
|---|---|
| Import | `sample/10-fastify/src/cats/cats.service.spec.ts:2` imports the sibling CatsService. |
| Import | `sample/15-mvc/src/app.module.ts:2` imports the sibling AppController. |
| Import | `integration/hello-world/e2e/express-not-found.spec.ts:11` imports the loopback helper. |
| Import | `packages/platform-express/multer/interceptors/files.interceptor.ts:12` imports the multer constants. |
| Import | `integration/hello-world/e2e/exclude-middleware-fastify.spec.ts:17` imports its sample AppModule. |
| Call | `inherited-http-filter-tcp.spec.ts:144` constructs RpcException. |
| Call | `header-versioning-node.spec.ts:344` calls `Test.createTestingModule`. |
| Call | `security-headers.ts:285` calls the local `pick` at line 446. |
| Call | `json-socket.spec.ts:874` constructs JsonSocket. |
| Call | `standard-schema-validation.pipe.ts:102` calls `resolveMaxErrorMessagesLength`. |

## sqlalchemy/sqlalchemy

The shallow checkout took 3.81 s. Git counted 918 tracked entries, 27,476,472 expanded bytes and a 5,933,003-byte pack plus index. The 681 supported files are Python. Cockpit discovered 680 after filtering one directory. Both GitHub runs used the same SHA. No ingestion limit was reached.

- **Cold and warm.** GitHub returned HTTP 200 in 52.98 and 42.51 s. Clone took 5.43 and 3.46 s, and analysis 47.00 and 38.87 s. Bodies were 75,901 and 75,922 bytes. Node peaked at 124 and 99 MiB. The renderer peaked at 190 and 208 MiB, with 5.9 and 8.0 MiB JS heap. Both containers sampled 1,024 MiB, exited 137 and were destroyed. Docker's retained events showed a forced kill on cold and an explicit OOM on warm. Cold timing is consistent with the default native deadline.
- **Coverage and trust.** Python Stable, failed, 0 of 680 analyzed, with 680 marked “Unsupported or unverified.” The warm coverage detail said “The isolated analyzer exited unsuccessfully.” There were no dependency or call edges, no recorded unresolved sites and no third-party names. These zeros describe a failed analyzer. The collapsed coverage panel carried the cause. The successful-looking graph screen said “No dependencies between visible nodes.”
- **Overview.** Seven nodes and no arrows. `examples`, `lib/sqlalchemy` and `test` form a usable directory inventory, but offer no orientation by dependencies. The worker took 68 ms and draw took 52 ms in the warm run. Expanding `test` (333 indexed files) gave 19 nodes and no edges, with 72 ms worker and 57 ms draw. Both views stayed under the caps. The default screenshot was 71,170 bytes and coverage was 92,499 bytes.
- **Start here and queries.** It listed ten alphabetic files with zero dependents, starting at `examples/__init__.py`. Python entry-point detection was correctly marked unavailable. The zero cycle count was uninformative. The path from `examples/__init__.py` to `tools/warn_tox.py` showed no path and zero unresolved sites. Impact on `examples/__init__.py` showed zero at every depth. There was no callable hub and no evidence-bearing edge. Zero of ten spot checks were possible.
- **Snapshot.** The default failed result exported 76,147 bytes. Re-import restored its graph and the same no-path result with the backend blocked and zero API requests. The result had zero candidate evidence ranges, so there was nothing to cut.
- **Local workaround.** A separate folder run raised the native memory and time limits to 3 GiB and 135 s. It took 146.48 s wall, including 139.11 s of analysis. Docker peaked at 2,685 MiB, Node at 147 MiB and Chromium at 187 MiB. The coverage panel said “The isolated analyzer timed out.” It still analyzed 0 of 680 and returned zero edges. The 76,009-byte local snapshot also restored only the discovered structure. The override is no evidence that raising the limits fixes SQLAlchemy.

## prometheus/prometheus

The shallow checkout took 6.18 s. Git counted 1,794 tracked entries, 32,183,777 expanded bytes and a 7,146,825-byte pack plus index. The 1,056 supported files were 784 Go, 247 TypeScript, 21 JavaScript and 4 Python. Both browser results reported the same SHA. No ingestion limit was reached.

- **Cold and warm.** GitHub took 97.99 and 93.05 s to a settled cap screen. Clone took 7.07 and 6.69 s. Analysis took 89.09 and 84.96 s. Excerpt retention took 150 and 113 ms. Both bodies were 15,045,240 bytes. Node peaked at 532 and 538 MiB. The peak among sequential native containers was 589 and 614 MiB. The renderer peaked at 161 and 170 MiB, with 18.5 and 32.7 MiB JS heap. Both native containers exited 0 in both runs. The first native start was recorded more than 60 s after the click, so container duration alone cannot explain the wall time.
- **Coverage.** Go Stable, partial, 15 of 784 analyzed and 769 unsupported or unverified. The UI says some packages have compiler errors or missing offline dependencies. Python Stable, failed, 0 of 4, all agent helper files under `.agents/skills`. The core scanner discovers these files and the Python analyzer skips hidden directories. TypeScript Stable, complete, 236 of 247 with 11 excluded. JavaScript Stable, complete, 8 of 21 with 13 excluded. Partially analyzed Go files still contributed relationships.
- **Trust.** Of 1,701 resolved dependency edges, 1,088 were Go package edges and 613 file imports. There were zero heuristic dependency edges, 931 resolved and 16 heuristic call edges, plus 115 resolved module-initialization sites. Diagnostics contained 1,450 unresolved imports (867 Go offline loading and 583 JS/TS) and 14,432 unresolved plus 138 ambiguous calls. The third-party index had 1,338 sites, led by `github.com/prometheus/common` (277), React (142) and `github.com/prometheus/client_golang` (117). The Kubernetes file inspector showed those two Go modules plus `k8s.io/api`, `k8s.io/apimachinery` and `k8s.io/client-go`.
- **Overview.** The app displayed “This view has 134 nodes and 328 edges. The overview allows 90 nodes and 260 edges.” Zero top-level nodes rendered. The 113 Go package nodes sit at repository root alongside 21 folders. The focus chooser offered all 21 directories. The default screenshot was 70,795 bytes and coverage 122,593 bytes. A new reader gets a menu and no map. Focus on `web` (282 indexed files, the largest folder) gave seven nodes and zero arrows with one visible top-level compound. It took 526 ms from chooser action to settled view, including the harness settling window. Worker-only duration was missed. Scoping avoided both caps, but the largest branch with no visible edges offered little orientation.
- **Start here.** The leading file is the Mantine API module with 28 dependents, followed by its PromQL AST (23) and settings slice (20). This is plausible for the frontend. Go package edges point to package nodes and the file fan-in cannot represent those hubs. Nine cycles, largest 17 files, were dominated at the top by frontend graph files. Zero explicit entry points is misleading for a runnable server. `cmd/prometheus/main.go` exists and appears among the Go files outside verified coverage. The panel only called out Python entry-point detection as unavailable.
- **Queries.** From `web/ui/mantine-ui/src/pages/query/ExplainViews/BinaryExpr/BinaryExpr.tsx` to `web/ui/mantine-ui/src/pages/query/urlStateEncoding.ts`, the UI found a six-hop path and a seven-hop alternative. The shorter path drew 12 nodes and 6 edges. The check took 715 ms after selecting endpoints, including layout and opening the first hop. Impact on the Mantine API file returned 28, 35, 36 and 36 dependents at depths 1, 2, 3 and All. The list and graph both stayed available, up to 47 nodes and 68 edges. `decodePanelOptionsFromURLParams` had 36 resolved caller edges. Its focused call canvas had 39 nodes and 38 edges, useful despite clipped labels. A separate offline Go query from `cmd/prometheus/main.go` to `promql/engine.go` showed “No path found in the analyzed graph.” It reported 25 unresolved import or include sites at the endpoints. The file-to-package representation cannot by itself establish file-to-file reachability.
- **Reference.** Network-enabled `go list -deps -json -e` reached the 150 s reference deadline while downloading modules and emitted no package data. A second reference used Go 1.27.1, Linux amd64, CGO disabled and empty offline module caches over the five workspace members. It returned 557 packages including 122 local packages. 209 packages reported errors and 106 local packages had dependency errors. Both tools found the same 538 comparable non-test local package import pairs with zero disagreements. This compares visible workspace import relationships under matched offline conditions. External imports, test-only edges, calls and complete type-check coverage were outside that comparison.
- **Snapshot.** 15,277,153 bytes. With the API blocked, import restored the capped overview and the same six-hop frontend path rendered. The hop inspector reopened with source locations. There were zero API requests. Of 30,887 unique ranges, 3,021 excerpts were stored (524,244 bytes as a JSON map). There were 27,866 nonempty omissions (7,774,759 units) and 248 retained truncated ranges (402,249 units removed). The ten sampled inspectors showed locations and no excerpts. No retained-text mismatch was found.

All ten sampled edges opened and agreed with the source. Both sampled Go package edges had the correct import target and no invented destination file.

| Kind | Evidence checked against checkout |
|---|---|
| Import | `web/ui/react-app/src/pages/status/Status.tsx:5` imports PathPrefixContext. |
| Package | `web/api/v1/api.go:57` imports the PromQL parser package. |
| Import | `ServiceDiscoveryPage.tsx:23` imports ErrorBoundary. |
| Import | `UPlotChart.tsx:6` imports settingsSlice. |
| Package | `discovery/uyuni/uyuni.go:35` imports the targetgroup package. |
| Call | `CustomInfiniteScroll.test.tsx:71` calls the local `scrollToEnd` arrow at line 55. |
| Call | `formatSeries.ts:22` calls `maybeQuoteLabelName` in PromQL utils. |
| Call | `ResolutionInput.tsx:37` calls `getEffectiveResolution` in queryPageSlice. |
| Call | `hybrid.ts:171` calls the local `dedupeCompletions` at line 200. |
| Call | `HistorgramHelpers.test.tsx:147` calls `findMaxNegative` in HistogramHelpers. |

## google/guava

The shallow checkout took 14.90 s. Git counted 3,293 tracked entries, 35,819,568 expanded bytes and a 3,942,958-byte pack plus index. Supported sources were 3,207 Java and 2 JavaScript. GitHub results matched the checkout SHA. No 5,000-entry, 50 MiB or Git deadline limit was reached. The default native deadline was reached after checkout.

- **Docker interruption.** Docker Desktop's Linux pipe disappeared after the Prometheus runs. The first Guava pair returned discovery plus available JavaScript in 14.84 and 11.83 s (Node 237 and 239 MiB, renderer 165 and 214 MiB). Java coverage said “The Docker daemon is unavailable or inaccessible. Start Docker and check access to the active Docker context.” The first cancellation attempt found no analyzer container and did not verify native cancellation. I started Docker Desktop, verified the original image ID and repeated Guava with a healthy engine. The engine reported 8,131,915,776 allocated bytes after restart.
- **Cold and warm with Docker.** GitHub took 67.65 and 72.46 s. Clone took 7.98 and 10.88 s. Analysis took 58.12 and 60.35 s. Bodies were 586,756 bytes each. Node peaked at 243 and 248 MiB, Docker at 735 and 720 MiB and the renderer at 206 and 252 MiB (7.5 and 9.3 MiB JS heap). Both containers exited 137 after the native timeout and were destroyed. The warm overview took 225 ms worker and 183 ms draw. These timeout-limited totals were lower than Prometheus.
- **Coverage and trust.** Java Experimental, failed, 0 of 3,207 analyzed and all 3,207 marked unsupported or unverified. The exact message for both native runs was “The isolated analyzer timed out.” JavaScript Stable, complete, 2 of 2. Four JavaScript callables survived without edges. There were zero dependency edges, call edges, unresolved sites or third-party names. No evidence-bearing edges were available for the ten full-repo spot checks.
- **Overview.** The default had six top-level nodes and no edges. It distinguishes Android, tests and main source folders. A new reader gets no relationship map. Expanding `android` (1,554 indexed files) showed nine nodes and no edges, with 224 ms worker and 148 ms draw. The default screenshot was 69,264 bytes and coverage 114,267 bytes.
- **Start here and queries.** The leading file, `android/guava-testlib/src/com/google/common/collect/testing/AbstractCollectionTester.java`, was an alphabetic zero-dependent tie. Java entry points were correctly marked unavailable. The zero cycles are uninformative. A path from that testlib file to `guava/src/module-info.java` showed no path and zero unresolved sites. Impact returned zero at every depth and there was no call hub.
- **Snapshot.** The full timeout result exported 587,105 bytes and imported with zero API requests and the same no-path answer. All four candidate excerpts belonged to JavaScript evidence and were stored unchanged (603 bytes as a JSON map). No Java evidence had been produced to retain. The earlier Docker-off result additionally exported a 587,191-byte snapshot.
- **Cancel while native analysis was running.** I kept the prior full-repository result visible in Files view and started another GitHub analysis. I clicked Cancel analysis 23.86 s after Analyze, after Docker reported the live mounted container. The same 90 nodes and 0 edges stayed visible. Docker recorded the analyzer destroyed around 0.26 s after the click. Both `cockpit-repo-AQJcto` and `cockpit-native-dB0g03` were present during analysis and gone at the 1.22 s check after cancel. The test also verified no remaining analyzer container. The retained result was a timeout result with a usable file inventory and no Java edges.

### Local module workaround

I selected the existing `guava/` module from the same shallow checkout in the local folder picker. This kept the default native limits and gave the analyzer 608 Java files instead of the full 3,207. It finished in 40.24 s, with 34.11 s analysis, and peaked at 300 MiB Node, 678 MiB Docker and 219 MiB renderer. The browser body was 25,478,980 bytes.

- **Coverage.** Java Experimental, partial, 125 of 608 analyzed, with 483 outside verified coverage. The UI requested additional source roots or classpath entries. There were 2,129 resolved and 1,594 heuristic file edges. All 12,031 call edges and 432 module-initialization sites were heuristic. The result also reported 927 unresolved import sites, 636 unresolved calls and 4,189 ambiguous calls. No third-party module names were identified without a trusted classpath.
- **Overview and queries.** The default showed one `src` folder and no edges, despite a substantial graph inside it. Expanding `src` gave three nodes and no edges with 238 ms worker and 163 ms draw. Default and coverage screenshots were 55,317 and 91,479 bytes. The fan-in lead was `GwtCompatible.java` (330), then `Preconditions.java` (324). The annotation and utility hubs were plausible. Zero entry points fits a library. There were 21 cycle groups, largest 111 files, including interdependent collection implementations. The path between `util/concurrent/Striped.java` and `base/SmallCharMatcher.java` showed four, five and five hops. The short route had one resolved and three heuristic hops. Impact on `GwtCompatible.java` stayed in list mode at 330, 504, 531 and 531 dependents. `Preconditions.checkNotNull` had 1,000 heuristic caller edges. Its 90-node, 90-edge focused canvas was crowded and heavily abbreviated. The inspector exposed the resolution split and actual count.
- **Snapshot.** Exported 25,516,513 bytes. Offline import restored a 27-node, 100-edge saved view and the four-hop path with zero API requests. Of 41,710 candidate ranges, the result saved 3,456 (524,211 bytes as a JSON map). 38,254 nonempty ranges were omitted (4,033,977 units) and 83 retained ranges were shortened (28,102 units removed). No retained-text mismatch was found.

All ten seeded checks agreed with the checkout after selecting the exact line for the `Uninterruptibles` overload. The first pass picked the earlier overload at line 580 because the search provides the same name for all three. Selecting line 593 showed the call at line 598 and target at line 607. The file edge from `Hashing` is a same-package reference, which the inspector shows as reference evidence. File path hops can still label reference-only edges “Import,” which can mislead readers looking for an import statement.

| Kind | Evidence checked against checkout |
|---|---|
| Import | `UndirectedNetworkConnections.java:19` statically imports `GraphConstants.EXPECTED_DEGREE`. |
| Import | `MapMakerInternalMap.java:28` imports Ints and line 2348 references it. |
| Reference | `Hashing.java:220` constructs `SipHashFunction` in the same package. |
| Import | `Splitter.java:17` and `:18` statically import `Preconditions` helpers. Visible excerpts matched. |
| Import | `AllEqualOrdering.java:23` imports J2ktIncompatible. |
| Call | `AbstractMapBasedMultimap.java:554` calls `refreshIfEmpty`, declared at line 359. |
| Call | `Uninterruptibles.java:598` calls the three-argument overload declared at line 607. |
| Call | `MediaType.java:1109` calls `withParameter`, declared at line 1094. |
| Call | `AbstractTable.java:136` calls `Maps.safeGet`. |
| Call | `TreeRangeSet.java:428` calls `Range.all`. |

## curl/curl

The shallow checkout took 7.08 s. Git counted 4,694 tracked entries, 19,017,646 expanded bytes and a 5,442,275-byte pack plus index. The 1,174 supported files were 1,116 C or C headers, 2 C++ and 56 Python. The 5,000-entry Git cap was at 93.9% utilization with 306 entries to spare. The 50 MiB limit and 60 s Git deadline were well clear. Both GitHub runs used the pinned checkout commit. There was no tracked compilation database or local build metadata added for the baseline.

- **Cold and warm.** GitHub took 99.38 and 94.84 s, the slowest default pair. Git clone took 8.88 and 10.53 s, analysis 88.34 and 82.28 s, and excerpt retention 710 and 777 ms. Both bodies were 939,331 bytes. Node peaked at 169 and 199 MiB. Docker peaked at 224 and 212 MiB. Chromium peaked at 228 and 252 MiB, with 9.8 and 11.6 MiB JS heap. The Clang containers exited 0. The later Python container timed out both times. Its deadline consumed roughly 45 s without contributing Python edges.
- **Coverage.** C Experimental, partial, 210 of 1,116 analyzed. There were 848 files under “Missing compile commands” and 58 under “Unsupported or unverified,” including public headers. C++ Experimental, partial, 0 of 2 analyzed with two missing compile commands. Python Stable, failed, 0 of 56 with 56 unsupported or unverified and “The isolated analyzer timed out.” Clang also said “Clang omitted call evidence from translation units with compiler errors” and “Some translation units use Clang defaults because compilation metadata is missing or paths do not match.”
- **Build setup messaging.** The no-database result matched the expected Experimental label and `no-compile-db` skip reasons. “Missing compile commands” and “translation units” are opaque to a new user. The UI gives neither the name `compile_commands.json` nor a way to generate it. CMake was unavailable on the Windows PATH, Ubuntu WSL and the existing analyzer image, so the compile-database comparison was skipped. The default GitHub intake succeeded and there was no full local-folder fallback.
- **Trust.** All 1,913 file edges were resolved includes under the active fallback settings. There were no heuristic file edges, 845 unresolved include sites, zero unresolved imports, zero call edges and four unresolved call sites. Only one callable was recorded. There was no function hub. No third-party names were shown. The include labels are valid for the observed build context, with broad gaps outside it.
- **Overview.** Seven top-level nodes, `CMake`, `docs/examples`, `include/curl`, `lib`, `projects`, `src` and `tests`, with no visible edges. The warm worker time was 219 ms and draw was 174 ms. The largest folder, `tests` (536 files), expanded to 20 nodes and zero edges within both caps, with 297 ms worker and 213 ms draw. The directories are legible to a newcomer, but the view still resembles an inventory despite 1,913 internal edges. The screenshots were 69,431 bytes for default and 112,343 bytes for coverage.
- **Start here and queries.** `tests/libtest/first.h` had 307 dependents and `lib/curl_setup.h` had 203. That order is plausible for a graph including test sources. The panel showed one OS400 entry point, `projects/OS400/curlmain.c`. It missed the normal CLI entry point under `src` in this run. That is misleading unless the narrow coverage is visible. Zero cycles describes the returned include graph. A three-hop include path from `lib/request.c` to `lib/vdns/dnscache.h` opened on six nodes and three resolved edges, including the excerpt at `lib/request.c:26`. The cross-folder query from `src/tool_main.c` to `lib/vdns/dnscache.h` found no path and reported four unresolved sites near the endpoints. Impact on `tests/libtest/first.h` returned 307, 316, 316 and 316. The list retained all results at every depth, grouped in `tests/libtest`, while the canvas stayed off. I opened the sole callable, OS400 `main`, in Functions. It had zero callers and callees, and its inspector listed the four unresolved calls.
- **Snapshot.** 977,873 bytes. With the API blocked, import restored the data and the same three-hop graph, with the first include excerpt visible and zero API requests. All 2,763 candidate ranges were stored (180,783 bytes as a JSON map). No nonempty range was omitted. One text span lost 1,254 units to the per-range cap. No retained-text mismatch was found.

All ten sampled include edges opened and matched the source and visible excerpts. No call edges were available to sample.

| Source location | Target header |
|---|---|
| `lib/imap.c:73` | `lib/curl_sasl.h` |
| `src/tool_cfgable.c:32` | `src/tool_main.h` |
| `lib/cf-socket.c:78` | `lib/conncache.h` |
| `projects/OS400/os400sys.c:56` | `projects/OS400/os400sys.h` |
| `tests/libtest/lib3033.c:26` | `tests/libtest/testtrace.h` |
| `lib/curl_sasl.c:43` | `lib/vauth/vauth.h` |
| `src/slist_wc.h:26` | `src/tool_setup.h` |
| `tests/libtest/lib766.c:25` | `tests/libtest/first.h` |
| `tests/libtest/lib536.c:25` | `tests/libtest/first.h` |
| `lib/hash.c:24` | `lib/curl_setup.h` |

## What earlier measurements did and did not cover

- The 2,000-file synthetic fixture in [the earlier performance report](../PERFORMANCE.md) took 3.39 s in the upload pipeline and 350 MiB server RSS. Its small dependency chains did not model NestJS monorepo resolution, 28,599 callables, or an 82.59 MiB response. NestJS took about 44 s for analysis alone. The original figures are valid for their own workload. They would be misleading as a real-world 2,000-file expectation.
- The earlier overview measurements exercised visible projections below the cap. Prometheus could not produce a default canvas even though it ingested successfully. The narrower option still worked. Large query data remained available, as confirmed by NestJS's 864-row Impact list. An interactive projection benchmark and a useful first screen are different tests.
- The previous single comparable Go corpus import pair did not measure coverage on workspaces that need many unavailable modules. Prometheus expanded that pair comparison to 538 shared pairs, while only 15 of 784 Go files reached verified coverage and the main entry point was absent. The README's Stable label describes the analysis path. The stress result shows why this remains easy to misread as a coverage guarantee.
- Small snapshots round-tripped as reported. NestJS produced a graph Cockpit could browse but could not download within the 32 MiB JSON cap. In NestJS and Prometheus, most candidate ranges kept their locations but lost excerpt text. Curl retained nearly all text despite the missing compilation database. Snapshot portability depends on result size, and evidence retention depends on both the individual and global excerpt caps.
- Guava was expected to be the slowest. Curl was slowest under the defaults, at 99.38 and 94.84 s, followed by Prometheus. The separate SQLAlchemy workaround took longer at 146.48 s with modified native limits. A shorter failed run does not show better analyzer throughput.

## Artifact inventory

All five clones, reference installs and caches, response captures, screenshots, exported snapshots, scripts, and application test workspaces used `C:\Users\Asus\AppData\Local\Temp\cockpit-stress-2026-12-13`. Chromium's first automation session used its automatic OS temp profile and artifact directories, which Playwright removed on exit. Later sessions used `tmp` inside the dedicated tree. Outside the scratch directory, the only repository addition is this document and its Git commit metadata. Docker created transient analyzer containers from the existing pinned image. No image was built or pulled for the test. Pre-existing golden checkouts and Docker artifacts are outside cleanup scope.

The dedicated tree held **2,265,652,885 bytes (2.11 GiB)** before deletion. That is 89,125 distinct files at 89,138 paths, counting hardlinked response captures once. Prometheus files and Go caches accounted for 1,836,641,315 bytes. The only remaining item in the test process temp folder was Node's compile cache, contained in the same tree. All 15 recorded analyzer names were absent from Docker after the runs. The three dangling images matched the starting inventory. An outside-root Cockpit workspace observed during the audit did not match any recorded test workspace and was excluded from cleanup. The dedicated tree is the sole deletion target after this report is committed.

## Prioritized problems

| Priority | Type | Observed problem | Estimated effort | Blocks showing the project to others? |
|---|---|---|---|---|
| 1 | Performance problem | Default native runs can lose an entire language's relationships. SQLAlchemy exceeded time or memory, Guava timed out at full scope, and curl spent about 45 s on Python with no output. | 4 to 8 days to profile and improve representative runs | Yes for a broad, whole-repository native demo. |
| 2 | Messaging problem | HTTP 200 and a populated folder view look like success after total analyzer failure. Zero fan-in, cycles and unresolved counts then look like findings. | 1 to 2 days | Yes for unsupervised use. Readers can draw the wrong conclusion. |
| 3 | Usability problem | Root-level package nodes can make the large-repo overview render nothing. Prometheus was forced into a folder menu. A focused folder can still show no edges. | 2 to 4 days | Yes for a large Go or mixed-language walkthrough. |
| 4 | Correctness bug | NestJS internal workspace aliases can be missed in the clean checkout even though the root config maps them. Fan-in and reachability are undercounted. | 2 to 4 days | Yes for demonstrations that promise full monorepo dependency answers. |
| 5 | Usability problem | NestJS results are explorable but too large for snapshot export. Users get no usable archive for this class of result. | 2 to 5 days | Yes for showing offline handoff of large results. |
| 6 | Usability problem | Most evidence ranges lost their excerpts in the large graphs. Many inspected relationships have only locations, and local imports have no GitHub fallback. | 1 to 3 days | Blocks a fully offline evidence walkthrough of large snapshots. |
| 7 | Messaging problem | Partial Go and C coverage can leave real entry points missing with no language-specific gap beside the entry list. Curl's compile commands advice gives no actionable path. | 1 to 2 days | Yes for a demo centered on entry-point discovery or C setup. |
| 8 | Usability problem | Overloads show identical names until the file line is compared, and hub graphs use dense, clipped labels. Java reference-only path hops can be labeled Import. | 1 to 3 days | A guided demo is possible. Large hub navigation remains awkward. |

## Follow-up measurements

The follow-up started from a clean tree with the trust fixes committed as `a8fc819` (coverage), `dd4446b` (TypeScript aliases) and `4072702` (golden coverage assertions). The six-repository golden run passed before and after the product changes with the same graph counts and coverage assertions. The captures below use the newer native analyzer image `cockpit-direct:coverage-audit`. GitHub URLs are checked against each recorded SHA since the input analyzes the repository's current HEAD. The transport replay isolates the changed browser and HTTP path using the same captured graph on both sides. The overview (`5c451c3`), compression and snapshot encoding (`a7d1f5f`), and progress stream (`7b0ce91`) are separate commits.

The build and lint passed. With the pinned image configured for native integration tests, `npm test` passed 15 server and 37 client tests plus the core suite. Two server cases requiring special test images were skipped. The browser fixture suite passed 35 checks with four opt-in checks skipped. The live Guava cancellation and curl folder comparison ran separately.

One Chromium harness wait for DevTools response completion did not settle even though the app had a graph. The fresh retry used the app's loading state and canvas as the completion checks and bounded the DevTools wait to 1.5 s. The settled browser times below include up to 1.5 s from that wait. The analysis and worker measurements use separate clocks and omit that wait. Missing DevTools byte or body timing samples are left unreported.

### Overview

Replaying the pinned Prometheus graph reproduced the blank canvas on the original browser build. The 113 root package nodes and 21 folders produced 134 nodes and 328 edges, and the original code refused the whole projection at 90 nodes or 260 edges. No edges were lost from the index. A Chromium regression test exercises the same visible counts. The current build uses 150 nodes and 400 edges for the directory overview. File, function and other focused detail projections retain 90 nodes and 260 edges. An expansion that exceeds the limit preserves the visible map and offers narrower focus. An oversized initial view tries the next coarser representation, including grouping root files and packages. If that also exceeds the limits, the browser shows a list ordered by visible dependency connections and keeps the folder and file actions available. Tests exercise both fallback outcomes.

The harness expanded real folders breadth first within each limit and used the production ELK worker and Cytoscape canvas in Chromium. Layout measures the worker round trip. Draw measures from the worker reply to the first settled canvas draw. Values are medians of three trials except where noted. The larger NestJS projections were the slower case and drove the 150/400 choice.

| Repository | Cap, nodes / edges | Visible nodes / edges | Layout (ms) | Draw (ms) |
|---|---:|---:|---:|---:|
| NestJS | 90 / 260 | 90 / 245 | 370.5 | 601.1 |
| NestJS | 150 / 400 | 150 / 397 | 493.0 | 780.2 |
| NestJS | 300 / 800 | 233 / 800 | 685.4 | 1,765.5 |
| NestJS | 500 / 1,500 | 500 / 1,452 | 1,178.1 | 3,180.6 |
| Prometheus | 90 / 260 | 134 / 328, refused | Unavailable | Unavailable |
| Prometheus | 150 / 400 | 150 / 347 | 376.2 | 394.4 |
| Prometheus | 300 / 800 | 300 / 561 | 562.6 | 794.9 |
| Prometheus | 500 / 1,500 | 500 / 842 | 727.0 and 915.6 | 1,148.3 and 1,237.0 |

The third Prometheus 500/1,500 trial was still arranging its graph when sampled. The new limit bounds draw cost and keeps the default visible. A visible view can still lack cross-folder edges or have gaps in verified coverage.

Both Prometheus GitHub reruns matched the pinned SHA and displayed the 134-node, 328-edge overview. Worker time was 478.4 and 353.6 ms and draw was 43.9 and 28.1 ms. Clone took 3.51 and 4.69 s and workspace analysis took 43.78 and 40.41 s. The large change in workspace time compared with the first report happened before graph transfer and layout. This run used the newer pinned analyzer image and did not isolate which environment or host conditions explain that change. Node, Docker, and renderer peaks were 563.7, 616.8, and 258.2 MiB cold and 611.4, 568.7, and 282.1 MiB warm. The earlier renderer settled on a limit screen. The after renderer drew the graph.

Go verified 15 of 784. JavaScript verified 5 of 8 eligible, TypeScript 37 of 236, and Python 0 of 4. The earlier report's JS/TS 'complete' label measured the prior definition of analyzed. The current verified-share status is partial for both. File and call counts stayed at 1,701 and 947, with 1,450 unresolved dependency sites and 14,514 unresolved or ambiguous call sites. The 6,173,573-byte snapshot loaded with the API blocked.

### Response and snapshots

The pinned post-trust-fix NestJS result occupied **86,880,831 bytes** as plain JSON (82.86 MiB). The stress run's 86,601,923 bytes came from the earlier resolver. The newer capture had 6,624 file edges and 11,931 call edges. Field sizes below measure each serialized value separately and exclude its key and outer punctuation.

| Field | Bytes | Share of result |
|---|---:|---:|
| Function graph | 72,699,156 | 83.68% |
| Symbol usage | 10,430,543 | 12.01% |
| File or package edges | 2,317,345 | 2.67% |
| Source excerpts | 524,093 | 0.60% |
| Dependency issues | 434,331 | 0.50% |
| File or package nodes | 286,869 | 0.33% |
| External imports | 174,341 | 0.20% |
| Other fields and outer structure | 14,153 | 0.02% |

Within the function graph, unresolved call sites used 41,884,042 bytes, function nodes 12,273,596, call edges 11,024,353, diagnostics 6,729,414 and module calls 787,667. The excerpt budget is unrelated to the dominant fields. Gzip alone brought the wire payload to **4,353,288 bytes**. The browser still had to parse the full expanded JSON. Interning repeated strings reduced the prototype to 49.57 MB. Removing evidence exactly recoverable from call sites or issue locations reduced it to 40.88 MB. Packing source ranges brought the implemented format to **29,328,001 bytes** before gzip and **2,933,532 bytes** after gzip, excluding stream framing. The exported JSON snapshot was **30,500,699 bytes** (29.09 MiB) and re-imported with the same file and call edge counts. The call graph stays available from the original result. Snapshots retain the 32 MiB file and gzip decompression limits. Tests cover old snapshots, invalid references, excessive nesting and oversized gzip input.

| Chromium replay measure | Plain JSON, cold / warm | Compact with gzip, cold / warm |
|---|---:|---:|
| JSON parse (ms) | 279.5 / 187.5 | 107.9 / 116.2 |
| Click to first canvas (ms) | 1,707 / 1,277 | 1,005 / 820 |
| Sampled renderer working set (MiB) | 422.9 / 608.7 | 405.4 / 618.2 |
| Sampled JS heap (MiB) | 114.5 / 198.2 | 166.6 / 301.2 |

The replay excludes Git and analysis. JSON parse measures `JSON.parse`; decoding references and normalizing the graph also take browser time. The faster parse and lower wire size did not yield a warm memory saving. Heap use while decoding or replacing a large graph remains a concern.

The two live NestJS GitHub runs matched the original SHA. Git took 3.27 and 4.12 s, and workspace analysis took 47.59 and 49.57 s. Chromium parsed the compact result in 110.6 and 95.7 ms. The four-node overview took 274.9 and 108.4 ms in the worker, then 6.9 and 12.8 ms to draw. Renderer working set peaked at 454.5 and 458.5 MiB, JS heap at 165.7 and 206.5 MiB, and Node at 1,740.6 and 1,773.9 MiB. The server-side measurement includes the scratch observer's raw JSON serialization. The compact export downloaded at 30,500,701 bytes and loaded with the analysis API blocked. The file-edge increase from 5,774 to 6,624 is the previously committed TypeScript alias change. Call counts are identical.

### Request progress and cancellation

The earlier server exposed one final JSON response, which left the browser unable to distinguish cloning, discovery and analysis. Browser requests now opt into newline-delimited stage events on that same request. The current labels cover acquisition, discovery, each detected language, graph construction and transfer. Existing clients can still request JSON. The API test reads the acquire event before aborting a compressed response during repository acquisition, then confirms workspace cleanup. The browser tests cover progress labels and protection against a canceled response replacing a newer result.

In the original observed NestJS capture, response headers arrived at 46.46 s. In the two new live runs, the acquisition stage appeared about 92 and 100 ms after timing started. Transfer appeared at 53.22 and 56.30 s.

On the live SQLAlchemy run, GitHub returned `9a038afe71595aa9904de946baec8d10ff50a0a6`, ahead of the pinned commit. That SHA settled in 34.82 and 53.35 s. Python verified 0 of 681 in both runs. The cold warning displayed “Python analysis failed. The isolated analyzer was killed (exit 137). It may have reached its memory limit. No edges were returned.” Warm displayed “Python analysis failed. The isolated analyzer timed out. No edges were returned.” Both peaked at 1,024 MiB in Docker. The two inventory canvases each showed seven nodes and zero edges. These measurements describe the new HEAD.

The original pinned SQLAlchemy checkout was reanalyzed through the folder picker. Archive extraction took 2.05 and 2.16 s, and workspace analysis 38.11 and 39.07 s. Both runs reported exit 137 and zero dependency and call edges. The UI showed seven directory nodes and the failure warning. Node, Docker, and renderer peaks were 121.8, 1,008.0, and 161.8 MiB cold and 118.0, 1,000.0, and 253.2 MiB warm. The 76,125-byte folder snapshot loaded with the API blocked. Changing acquisition paths did not recover Python analysis.

On Guava's cold run, the browser showed acquisition, JS/TS, Java, build and transfer. Git took 4.58 s and workspace analysis 45.05 s. Docker recorded Java create to start in 0.23 s and exit 1 after 40.40 s. The UI said “Java analysis failed. The isolated analyzer exited unsuccessfully. No edges were returned.” Java verified none of its 3,207 files and JavaScript verified both eligible files. The directory inventory contained six nodes and no edges. Node, Docker, and the renderer peaked at 368.6, 720.8, and 115.7 MiB. The previously reported Java timeout is one failure mode. The cold rerun failed before the deadline.

On warm Guava, the Java container exited 137 in 15.07 s and Docker destroyed it. Docker recorded no OOM event. The browser stayed on Java until the stream failed, then showed “network error” and offered retry. Node, Docker, and the renderer peaked at 342.7, 214.1, and 185.0 MiB. There was no final graph event, so there is no warm coverage or edge count for that request. The previous graph remained visible and exported to a 587,126-byte snapshot. The [Guava stream follow-up](#guava-stream-follow-up) found Windows standby during the request.

The separate Guava cancellation check loaded the completed cold graph from its snapshot, started a real GitHub analysis, waited for the Java stage and the live analyzer container, then clicked Cancel. Chromium recorded `net::ERR_ABORTED`. All six node IDs and the edge set stayed the same. Docker no longer listed `cockpit-native-30b2fe8d-6d30-4122-819d-9b2037ae3ada`, and the request workspaces `cockpit-repo-cxVqFz` and `cockpit-native-5hGUYd` were gone. This was a separate request from the warm network failure.

### Curl profile and compilation database

The pinned local capture without a compilation database spent **84.10 s** in workspace analysis, excluding Git. The C/C++ provider took **37.04 s** and the Python provider took **46.90 s**. Excerpt retention took **178 ms**. C verified 174 of 1,116 files, C++ verified 0 of 2, and Python verified 0 of 56. The capture returned 1,779 resolved includes and zero call edges. The earlier 1,913 includes came from a different native run. Clang has an internal wall budget and the result can vary with which translation units finish.

Earlier Docker events measured 31.85 s cold and 27.10 s warm from Clang container start to exit, and 44.63 s cold and 44.54 s warm for Python. The provider times include preparation, the native process and result handling. They do not isolate container startup or header parsing. Clang runs its translation units in one process, so per-file host process spawning does not account for the time. Two sequential native providers dominate this capture. Skipping Python or changing Clang's time budget would change analysis coverage, so the curl profiler did not change their behavior.

The follow-up GitHub cold run matched the pinned curl SHA. Clang's Docker create-to-start interval was **0.26 s**, followed by **33.55 s** from start to exit. Python took **0.24 s** from create to start and **44.75 s** from start to forced exit. The 40.02 s C/C++ and 48.36 s Python browser stage intervals also cover source staging and result handling. These timings rule out container startup as the dominant cost. Header work remains inside the Clang process total. The run verified 175 of 1,116 C files, produced 1,913 resolved includes and returned zero call edges.

A throwaway Linux container with CMake 3.31.6 and Clang 19 configured the pinned curl source with optional integrations, examples and tests disabled. Configure took 142.5 s and generation 23.0 s. It produced a 438,845-byte `compile_commands.json` with 254 commands for 238 distinct source files and a 20,994-byte generated configuration header. For the configured folder upload, the generated header was copied into the upload tree and its compiler include paths were remapped to the analyzer mount. The analyzer sandbox retained the same offline, read-only settings for both uploads.

| Curl folder-upload result | Without database | With database and generated header |
|---|---:|---:|
| Browser settled (s) | 99.11 | 99.65 |
| Workspace analysis (s) | 88.45 | 88.39 |
| C verified / discovered | 174 / 1,116 | 304 / 1,117 |
| C++ verified / discovered | 0 / 2 | 0 / 2 |
| Python verified / discovered | 0 / 56 | 0 / 56 |
| File edges, resolved / heuristic | 1,818 / 0 | 1,275 / 0 |
| Call edges, resolved / heuristic | 0 / 0 | 4,550 / 0 |
| Unresolved includes | 522 | 164 |
| Unresolved or ambiguous calls | 4 | 1,777 |
| Overview nodes / edges | 7 / 0 | 8 / 2 |
| Snapshot (bytes) | 812,506 | 5,867,071 |

The generated header accounts for the extra discovered C file. The configured graph recorded compilation context on 1,274 of 1,275 include edges and listed 2,172 callables, up from one. The C skip counts for missing compile commands fell from 660 to 144 while unsupported rose from 250 to 668. Cockpit also reported conflicting commands and Clang exhausting its translation-unit budget. The configured result still missed the CLI entry point. This experiment represents one Linux build configuration. It does not establish a complete graph for curl's other build options and targets. Both folder snapshots loaded with the analysis API blocked.

The two pinned curl GitHub runs without a database returned the same 1,913 resolved includes, 845 unresolved includes, zero call edges and four unresolved call sites. Both verified 175 of 1,116 C files, zero of two C++ files and zero of 56 Python files. Git took 14.52 and 9.42 s. Workspace analysis took 88.76 and 81.24 s. Node, Docker, and renderer peaks were 177.6, 212.4, and 171.8 MiB cold and 174.8, 214.3, and 186.3 MiB warm. Both views displayed seven directory nodes and zero visible edges. The 978,200-byte GitHub snapshot loaded offline.

### Browser checks at scale

No GitHub rerun reported an ingestion limit. The closest measured checkout was curl at the original 4,694 of 5,000 entries. Screens were captured at 1550 by 1000. The four-node NestJS overview is easy to read. The Prometheus overview renders its full projection, but 113 root package nodes push the fitted layout into a narrow, faint column. Its labels need zoom before they help a new reader orient. SQLAlchemy and Guava show directory inventories with prominent analyzer failure warnings. Curl's configured overview visibly adds dependencies between `lib`, the public headers and the generated header folder.

Each completed repository result was imported with all analysis API requests blocked. The feature checks below sent zero API requests. Folder expansion times start when ELK receives the job and omit browser automation waits. Impact uses all depths. Both zero-result dependency checks come from failed native graphs.

| Repository | Largest-folder expansion | ELK / draw (ms) | Path query | Impact |
|---|---|---:|---|---|
| NestJS | `packages`, 14 nodes and 51 edges | 764.8 / 67.1 | Three five-hop paths | 1,718 dependents, list |
| SQLAlchemy | `test`, 19 nodes and zero edges | 393.2 / 21.5 | No path, zero unresolved sites at endpoints | Zero dependents |
| Prometheus | `web`, 140 nodes and 346 edges | 1,454.1 / 119.7 | Six-hop and seven-hop alternatives | 36 dependents, graph and list |
| Guava | `android`, nine nodes and zero edges | 472.9 / 16.8 | No path, zero unresolved sites at endpoints | Zero dependents |
| curl | `tests`, 20 nodes and zero edges | 454.6 / 12.5 | One three-hop include path | 316 dependents, list |

- NestJS's common barrel led direct fan-in with 1,147 dependents, up from 723 in the original run. The alias edges raised the all-depth Impact result from 864 to 1,718. The panel showed 18 cycle groups, largest 67 files, and no entry points. The function inspector for `Test.createTestingModule` still showed 550 resolved callers. The leading third-party names remained `rxjs`, `supertest` and `@nestjs/graphql`.
- Prometheus's Mantine API module still led direct fan-in with 28 dependents. The panel showed zero entry points, nine cycle groups and a largest cycle of 17 files. The `decodePanelOptionsFromURLParams` inspector showed 36 resolved callers and two resolved callees. The leading third-party names were `github.com/prometheus/common`, React and `github.com/prometheus/client_golang`. Go had 536 unsupported or unverified files and 233 with unresolved symbols.
- SQLAlchemy and Guava had no connected callable, comparable dependency edge or third-party name on the full-repository runs. Their zero fan-in reflects the directory inventories left by failed analyzers.
- Curl still had one fallback callable with no call edges. The configured folder result returned one cycle group of four files. It identified no entry point and no third-party package names.

I sampled 30 edges across the three repositories with edges. All 10 Prometheus and all 10 curl locations opened in the inspector and matched the pinned source. Eight NestJS locations opened and matched. The source text and targets agreed for the other two NestJS call sites, `Body(new ParseIntPipe())` and `new ExpressAdapter(express())`. The harness could not select their callers in the function search, so those two inspector checks remain unverified. The sample found no source relationship mismatch.

The reference checks used the same earlier scope. Madge 8.0.0 ran from the pinned NestJS checkout with its root `tsconfig.json`, restricted to analyzed TypeScript endpoints in `packages` and `integration` and excluding `*.spec.ts` consumers. Cockpit matched **2,964 of 3,396 Madge pairs with resolved edges (87.3%)**, unchanged from before the alias fallback. Another 432 pairs matched as heuristic edges inferred from the root config. Madge used that same config, so its result does not independently verify those pairs. On Prometheus, offline `go list -deps -e` and Cockpit both returned 538 non-test local package pairs. A preliminary count also found 41 Cockpit pairs with external target packages, outside the offline local-package reference.

| Snapshot evidence | Candidate ranges | Retained | Omitted nonempty | Text units omitted | Truncated ranges / text units |
|---|---:|---:|---:|---:|---:|
| NestJS | 158,880 | 2,927 | 155,953 | 37,115,781 | 205 / 319,993 |
| SQLAlchemy | 0 | 0 | 0 | 0 | 0 / 0 |
| Prometheus | 30,831 | 3,021 | 27,810 | 7,762,649 | 248 / 402,249 |
| Guava | 4 | 4 | 0 | 0 | 0 / 0 |
| curl, GitHub | 2,763 | 2,763 | 0 | 0 | 1 / 1,254 |

The compact encoding kept the existing excerpt budgets. The retained text still matched the pinned checkouts. Exporting NestJS now works, while most of its evidence still consists of source locations.

### Guava stream follow-up

On 14 December 2026, I aligned the original browser run with the Windows Kernel-Power log and Docker Desktop logs. Times in this timeline use India Standard Time on 13 December.

| Time | Evidence |
|---|---|
| 23:46:32.754 | The original warm browser request started. |
| 23:46:53.448 | Windows entered Modern Standby. Event 506 names the lid as the reason. |
| 23:46:57.330 | The Docker daemon recorded Java exit 137. The VM log shows the Docker attach stream closing around the same time. |
| 23:46:59.661 | Windows recorded network disconnection in standby, event 172. |
| 23:48:15.090 | Windows recorded restored connectivity and started exiting standby. |
| About 23:48:17 | Chromium reported “network error”. The warm request kept the prior graph and had no final result event. |

The historical failure aligns with host standby while the request was open. The original run has no socket-level trace, so the exact TCP close reason cannot be recovered. Exit 137 alone cannot explain a missing result. In fresh Chromium runs at the same Guava commit, Java exceeded the 45 s analyzer deadline on each attempt and returned a coverage failure inside a complete graph response. HTTP finished cleanly and the browser reader reached the end of the response. The cold run settled in 69.82 s, and two warm runs settled in 69.16 and 66.51 s. All showed six overview nodes, two verified JavaScript files, and zero of 3,207 Java files verified.

I reproduced the same visible error during another warm Guava run by resetting only the test browser's TCP connection through a loopback proxy. The Java container was running when the connection dropped. These timestamps are relative to that reset.

| Offset | Trace |
|---:|---|
| 2 ms | Node recorded response `close` with `writableFinished: false`. The terminal graph record had never been sent. |
| 3 ms | The request's abort signal fired in the workspace analysis. |
| 17 ms | Chromium's stream reader threw `TypeError: network error`. The UI retained the previous graph and offered Retry analysis. |
| 22 ms | Chromium reported `net::ERR_CONNECTION_RESET`. |
| 26 ms | The gzip pipeline reported `ERR_STREAM_PREMATURE_CLOSE` after the socket had closed. |
| 373 ms | Docker destroyed the canceled Java container. |
| 1,907 ms | The harness confirmed the same graph node IDs and edges, an absent container, and removal of both workspaces. |

The reproduced failure starts at the connection. Gzip sees the close after the fact. The application already preserves the previous graph, cancels abandoned work, and offers retry. This follow-up leaves the Cockpit code and Windows power settings intact.

Retry analysis completed the next warm request in 67.22 s. A separate click on Cancel while Java was running produced a browser `AbortError`, preserved the graph, and removed that request's container and both workspaces. The six-repository golden corpus passed with unchanged counts and coverage assertions.

### NestJS peak memory follow-up

The live Chromium runs used NestJS `f4ec6fd9ff3881a2d8cc724b1c99de6be27048d3`. A fresh Node server and browser handled the cold run, then the same page and server handled the warm run. Scratch probes sampled process-wide Node RSS and marked worker and response phases. Chromium heap measurements came from in-page checkpoints and DevTools samples. The observer did not serialize an extra copy of the result. These runs use their own baseline because the earlier observer included that extra serialization and ran under different host load.

The largest worker growth was in symbol-usage indexing. In the unmodified cold run, worker heap increased from **699.8 MiB to 1,185.5 MiB** within that pass. Warm allocation samples grew by about **415 MiB** from the end of call analysis to the end of symbol indexing. TypeScript's `processNode`, `processNodes`, and `addSyntheticNodes` accounted for about **216 MiB** of the sampled allocations at that point. The identifier lookup went through the token tree, creating synthetic syntax and trivia. The reference map also held each consumer's symbols and node wrappers until the whole pass ended.

The Node process RSS high-water mark came later at gzip completion. On the unmodified cold run the analyzer worker had exited by then. The process was still at **1,239 MiB** after worker exit, and raw serialization, compact encoding and gzip raised it to **1,566 MiB**. The browser's separate climb came as it accumulated the response, parsed it, expanded ranges and built graph indexes. Cold heap was about **91 MiB** immediately before JSON parsing, **134 MiB** after parsing, and **186 MiB** after indexing. Warm, the previously displayed graph contributed to the heap while the next result loaded.

The change walks syntax nodes for each consumer, visits attached JSDoc for type references, and releases that consumer's reference map and temporary wrappers before continuing. It retains the same evidence and output schema. A focused comparison with the old implementation matched regular references, re-exports, shorthand properties, and JSDoc casts with interleaved consumer edges. No browser or response-pipeline code changed.

In the cold comparison with allocation sampling disabled on both runs, peak Node RSS went from **1,566.4 MiB to 1,225.8 MiB**, a **21.7% reduction**. The worker's heap increased by **113.3 MiB** during symbol indexing after the change, down from **485.7 MiB** before it. Chromium peaked at **194.5 MiB** in both runs. The complete cold run took **189.78 s before and 185.96 s after**. A separate cold run with allocation sampling enabled after the change peaked at **1,221.6 MiB** of Node RSS and **194.8 MiB** of Chromium heap.

In the warm replay with allocation sampling enabled on both runs, peak Node RSS went from **1,636.4 MiB to 1,223.1 MiB**, a **25.3% reduction**. Worker heap at the end of symbol indexing went from **1,321.1 MiB to 883.9 MiB**. The sampled live allocation growth across that pass dropped from **415 MiB to 106 MiB**. Both Node peaks were near the end of response transfer. Chromium peaked at **234.0 MiB before and 234.6 MiB after** at the first settled canvas. The same warm result took **211.84 s before and 214.14 s after** including acquisition, analysis, transfer and layout.

Every measured result contained 2,224 files, 6,624 file edges, 11,931 call edges, 21,674 symbol usages, 83,378 unresolved or ambiguous calls, and 34,203 function diagnostics. The raw graph and compact event had the same serialized lengths across the runs. The core suite and all six golden repositories passed with unchanged corpus counts and coverage checks.

### Remaining issues and follow-up artifacts

1. **Native coverage.** Prometheus still verifies 15 of 784 Go files in the pinned offline capture. SQLAlchemy and Guava need a new measured run under the retained analyzer limits. This blocks a broad native graph demo.
2. **Host standby interrupts active requests.** The original warm Guava request crossed a Windows standby and network disconnection. The retained graph and retry action limited the disruption.
3. **Large result memory.** The [NestJS peak memory follow-up](#nestjs-peak-memory-follow-up) lowered live warm peak Node RSS to about 1,223 MiB. Chromium still peaked at about 235 MiB at the first settled canvas. The earlier controlled replay peaked higher under its separate test method.
4. **Curl analysis time and missing context.** Sequential providers accounted for almost all of the analyzer wall time, including a Python timeout. The database recovered thousands of calls. Default fallback still has no call edges, and the UI's compilation guidance assumes familiarity with the build system.

The follow-up scratch directory is `C:\Users\Asus\AppData\Local\Temp\cockpit-followup-bench`. The final inventory measured **445,130,645 bytes (424.51 MiB) in 24,409 distinct files**. It held all five checkouts, browser profiles, screenshots, response and snapshot files, and curl's generated configuration. The standard application build also refreshed `core/dist` and `client/dist`. The only follow-up image is `cockpit-followup-cmake:throwaway`, `sha256:bc2cc1cfb2c53b5ef0fc9e3f446786ab075a4adb2824f6d5df2aac38a5968b30`. The final inventory found no test-owned process or native analyzer container still active. The scratch directory and throwaway image are the deletion targets after the report commit. The pinned golden checkouts and analyzer images remain outside cleanup scope.

## Native partial results diagnosis

The unchanged golden corpus passed against `cockpit-direct:coverage-audit`. The production host limits for these profiles were 2 CPUs, 1,024 MiB with no additional swap, and a 45 s analyzer-container deadline. The probes run the existing analyzer logic inside that sandbox with timing and memory messages on standard error.

| Analyzer | What produces each relationship today | What survives a native failure |
|---|---|---|
| Python | The Python AST finds syntax and declarations, but every emitted file dependency comes from a Jedi `goto` on an import token. Calls and static method checks also use Jedi. The adapter retains a script, AST, source lines and tokens for each parsed file. | The adapter prints one JSON object after traversing every file. A kill or exception before that print loses all Python relationships. |
| Java | JavaParser discovers syntax, source roots and callable declarations. The Symbol Solver resolves the explicit import edges, type-reference edges and call targets. The existing import loop skips ordinary wildcard imports. | The adapter prints one JSON object after discovery, parsing, indexing and semantic inspection. The 32 s internal check runs between nodes and cannot interrupt a single solver operation. |
| Go | `go/packages.LoadAllSyntax` loads package identities and type information together. The adapter can publish local package relationships from ill-typed packages. It suppresses concrete call edges from those packages even when `go/types` returns a candidate. | The adapter prints one JSON object after processing its package sets. A completed offline load can include partial data. The host keeps no prefix from a killed analyzer. |

The earlier Python `lib` and multi-module Java fixtures recovered imports under the old resolver. The zero-edge full-repository results do not demonstrate a broken layout resolver. The host rejects nonzero exits and deadlines rather than accepting incomplete output. Exit 137 alone cannot establish an out-of-memory kill. For the recorded Guava standby incident, the host logs and connection trace explain the interrupted request separately from analyzer performance.

The pinned SQLAlchemy checkout explicitly declares `where = ["lib"]`. The unchanged host returned a deadline after 49.25 s on the first run and exit 137 after 40.99 s on the second, including native snapshot preparation and cleanup. Guava returned host deadlines after 58.29 and 55.66 s. It also has 1,553 repeated package-and-filename combinations, including `ImmutableList` in the JRE, Android, and GWT source trees. The old globally ambiguous solver index cannot establish a target from the type name alone. A source-only resolver can prefer a matching declaration in the consumer's own module and leave competing cross-module targets unresolved.

On pinned Prometheus, the unchanged Go adapter emitted file rows for 436 of 784 discovered files. Only 15 were verified under the existing coverage rule, so 421 unverified files were returned by a package with non-nil `go/types` information. That count describes package information and does not establish that every call in those files had a type. The run returned 1,088 package edges and 10 Go call edges in 35.32 s, including native snapshot work.

| Pinned analyzer | Discovery | Parsing and setup before termination | Import, symbol and call resolution | Termination |
|---|---|---|---|---|
| SQLAlchemy Python | Directory traversal interleaved with setup. First sample at process start was 18.3 MiB. | 372 of 680 files reached the parse counter. AST parsing and tokenization took 5.52 s, and Jedi script setup took 15.31 s. At 24.89 s the analyzer cgroup reached 1,001.5 MiB. | The adapter never entered the import or call traversal. | Docker logged `oom`, then `die` with exit 137. Host wall time was 29.17 s including the snapshot. |
| Guava Java | Discovery ran for about 6 s, with 37.6 MiB in its last sample. | The last complete parser sample recorded 1,126 of 3,207 files and 24.53 s accumulated parsing. Peak sampled cgroup memory was 724.0 MiB. | The adapter never reached the declaration index, import, type or call traversal. | The host issued the 45 s timeout. Docker logged `kill` and `die` with no `oom` event in this run. Host wall time was 55.14 s including the snapshot. |

Neither adapter wrote any result bytes during those runs. The Guava trace puts the first bottleneck in parsing, before the expensive Symbol Solver traversal. The SQLAlchemy trace shows that creating and retaining every Jedi script can exhaust memory before the first import lookup.

### Go call coverage and offline vendoring

At pinned Prometheus `d1b193ef81573662daefb7d03f52f08eb9f25d11`, 421 of 769 unverified files contained a recorded expression type, declaration binding or identifier use. The new counter recorded concrete targets at 20,697 of 29,037 inspected call sites (71.3%). It covers named function and method bodies in loaded source, excluding nested anonymous bodies, known conversions and built-ins. A bound call to an external declaration contributes to coverage even when no local call edge can represent it. The result still verified 15 of 784 files and retained the same 1,088 resolved Go package edges and 10 resolved Go call edges. There was no prior call-site coverage counter.

The previous adapter forced `-mod=readonly`, and the folder picker and analyzer snapshot dropped the vendor manifest and non-source assets. The updated adapter selects `-mod=vendor` only when the selected module or workspace has a vendor manifest. It keeps all existing offline controls. The fixture verified two of two project files and resolved two of two call sites using a vendored dependency with a `go:embed` asset. Vendored files stayed outside the project graph. Vendor ZIP fixtures received HTTP 413 with `Zip contains too many entries (5000 limit).` for 5,001 entries and `Expanded zip exceeds the maximum size limit.` for an expanded vendor asset over 50 MiB. The test analyzer executable was cross-compiled from cached modules with Go 1.27.1. Its `go list` subprocess used the image's Go 1.27.4 toolchain.

### Native scheduling and partial output

The earlier curl traces showed sequential native providers, with Clang taking 31.85 s cold and 27.10 s warm and Python taking about 44.6 s both times. The server's two-request limit did not cause the serial execution. The awaited loop in core did. Native operations now share a cancellation-aware global queue. At two slots and 1 GiB per slot, two simultaneous analysis requests can use at most **2 GiB of analyzer memory combined**. The host had 15.63 GiB of physical memory and Docker had 7.57 GiB allocated. The cap excludes the Node server and browsers, which run outside this budget.

| Pinned local checkout | Sequential before | Bounded parallel after | What the run actually returned |
|---|---:|---:|---|
| curl, first request | 126.37 s | 61.08 s | Both old native outputs were lost at the host deadline. The after run returned 381 resolved includes, 45 heuristic Python imports and 3 heuristic Python call edges. |
| curl, immediate repeat | 107.39 s | 47.40 s | Resolved includes changed from 732 to 1,553. The after run again returned 45 heuristic Python imports and 3 heuristic call edges. |
| ItsDangerous | 42.53 s | 20.72 s | The after run completed 11 of 15 semantic files, with 33 of 38 call edges. Separate quieter checkout replays returned all 38 call edges in 9.66 s before and 6.29 s after. |

These timings start with an existing checkout and include discovery, snapshot copies, native execution and graph assembly. The first request in each process is the cold sample. Windows and Docker remain variable even without Git acquisition. The original GitHub browser runs returned 1,913 curl includes, so the faster local runs do not establish equivalent Clang coverage. A separate after capture returned all 1,913 includes in 37.18 s. Clang still checks between translation units, and Go keeps completed module loads. An in-flight Go module load has no independently retained structure if it cannot return data before the host stops it.

Pinned SQLAlchemy recovered 678 of 680 structural files, 9,843 heuristic file edges and one heuristic module-level call. Five files finished semantic processing. The 49.08 s checkout replay reached the unchanged host deadline after publishing its structural result. Docker stats sampled 214.9 MiB, compared with the original OOM trace that reached 1,001.5 MiB. The two files skipped by the structural parser use Python 3.14 template strings, while the analyzer runs Python 3.13.

Chromium's local folder picker recovered the same 9,843 heuristic Python file edges and 678 structural files in 77.95 s to the settled canvas. The semantic pass yielded zero completed files or calls in this run and the UI showed the time-limit reason. Sampled analyzer peak was 113.1 MiB. Node peaked at 502.7 MiB including response preparation. The earlier folder runs returned zero Python edges and sampled 1,008 and 1,000 MiB in the analyzer before exit 137. The two timing methods include different spans, so the measurement demonstrates recovery rather than a speedup.

Full Guava recovered structure for all 3,207 Java files and 6,107 resolved file edges in the pinned checkout replay. It emitted 31 semantic checkpoints and 1,167 unresolved call sites before the host deadline, with zero concrete call edges in this capture. The checkout replay took 112.83 s, including source snapshot work, concurrent benchmark contention and host cleanup. The structural record arrived 39.60 s after container invocation. Docker stats sampled 153.4 MiB. The global semantic solver still skips duplicate qualified types and has no third-party classpath from the workspace.

On the golden corpus, ItsDangerous retains all 36 old pairs and adds one heuristic pair from `url_safe.py` to `_json.py`. The source has a direct `from ._json import _CompactJSON` statement. JSON-java retains all 235 combined dependency pairs and 1,724 call edges on a complete semantic pass. Its structural check covers all 93 former explicit import pairs and 42 pairs previously recovered as semantic references. The remaining 100 pairs require the semantic pass.

### Snapshot validation follow-up

The old reader rejected dangling file and callable endpoints, rejected duplicate node and call IDs through its normalization check, and stopped reading oversized gzip while streaming. It could report the gzip error before cancellation reached the upstream stream. It accepted duplicate ordinary file edges, ignored unknown deeply nested view fields and accepted reserved keys in envelope metadata it did not read. It had no general per-array limit on raw snapshot tables. The importer now checks keys, depth and array lengths before graph expansion or normalization, identifies duplicate identities explicitly, and waits for an oversized gzip stream to cancel. Chromium renders an HTML tag and script payload as excerpt text and preserves the previous graph and inspector after a rejected import.

### NestJS heap retention diagnosis

The original warm 198.2 and 301.2 MiB figures were sampled peaks before explicit garbage collection. The repeated-load check uses Chromium DevTools to force garbage collection after opening the file and overview views. The live series uses the pinned NestJS checkout through the folder picker in one tab. The first result was exported once to supply an offline fixture. Five imports with the API blocked returned to the start screen by reloading, since Cockpit has no in-app reset. A second offline series replaced the snapshot in the same document to test for retention without a reload.

The first live load retained 50.95 MiB. The second retained 89.73 MiB after the export popover was opened and closed between analyses. A replay of the same compact NestJS graph reproduced the jump from 51.19 to 90.24 MiB. The second replay heap snapshot traced the first result's marker through the language coverage array and old React render context to a `V8EventListener`. Cockpit's global keyboard effect was recreated when the export dialog closed. It captured that render's state, and its dependencies did not change when another analysis replaced the result. The old event listener kept the first graph alive.

The fix registers one keyboard listener and reads current state through a React effect event. The post-fix cycle-two heap snapshot contained the current result's marker and no first-result marker. The Chromium keyboard checks passed for search focus, clearing the inspector with Escape, and fitting the graph. Cytoscape already destroys its instance and releases its event listeners on unmount. The layout worker terminates on completion, cancellation or failure, and export revokes its object URL. The heap snapshots pointed to the keyboard listener instead of those paths.

| Chromium replay after forced GC (MiB) | Load 1 | Load 2 | Load 3 | Load 4 | Load 5 |
|---|---:|---:|---:|---:|---:|
| Before the fix | 51.19 | 90.24 | 90.47 | 90.60 | 90.70 |
| After the fix | 50.71 | 53.25 | 53.51 | 53.65 | 53.76 |

| Chromium used JS heap after forced GC (MiB) | Load 1 | Load 2 | Load 3 | Load 4 | Load 5 |
|---|---:|---:|---:|---:|---:|
| Live analysis before the fix | 50.95 | 89.73 | 89.89 | 89.92 | 90.06 |
| Live analysis after the fix | 50.86 | 53.27 | 53.45 | 53.59 | 53.73 |
| Offline snapshot import before the fix | 49.00 | 49.03 | 49.10 | 49.08 | 49.09 |
| Offline snapshot import after the fix | 49.07 | 49.08 | 49.10 | 49.11 | 49.06 |
| Offline snapshot replacements in one document before the fix | 49.04 | 51.41 | 51.68 | 51.78 | 51.94 |

The fifth real analysis retained 36.33 MiB less heap after the fix. The fixed live series grew 5.6% from the first load and 0.8% from the second. All offline cycles used the 30,500,657-byte export and made zero API requests. Reloading the start screen reduced used JS heap to about 2.89 MiB after each offline import. The complete live cycles took 208.70 to 331.53 s before and 223.04 to 410.27 s after. Those spans include folder upload, graph transfer and briefly exploring both graph views under different host load.

### Final verification and test artifacts

The production build, `npm test`, Docker-backed native fixtures, HTTP disconnect cleanup test, and targeted Chromium checks passed. The final isolated golden run passed all six repositories. ItsDangerous gained the separately recorded import and retained all 38 calls. JSON-java retained 235 dependency pairs and 1,724 calls. A corpus run while browser benchmarks competed for resources timed out in Go on chi and recovered 33 of 38 ItsDangerous calls. Both cases triggered the corpus assertions, and the isolated rerun recovered the full expected counts under the same limits.

The dedicated scratch directory `C:\Users\Asus\AppData\Local\Temp\cockpit-native-tier-audit` held 15,686 files totaling 1,584,513,086 logical bytes (1,511.11 MiB). It held the pinned test checkouts, overlays, temporary workspaces, Chromium profiles, heap snapshots and measurements. The normal production build refreshed the ignored `core/dist` and `client/dist` directories. The final Docker inventory found no `cockpit-native-` containers. The scratch directory is the deletion target after this report is committed. Existing golden checkouts and analyzer images are outside cleanup scope.
