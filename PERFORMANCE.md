# Performance envelope

Measured 13 December 2026 on Windows 11 build 26300 with an Intel Core i5-13420H (12 logical CPUs), 15.6 GiB RAM, and Node.js 24.19.0. The Docker Desktop Linux engine was version 29.9.3 with 12 CPUs, 7.6 GiB RAM, and cgroup v2. Analyzer limits were 2 CPUs, 1 GiB RAM, 128 processes, and 45 seconds per container.

Each workload ran once, serially, against a fresh Cockpit server process. The HTTP timer starts with the ZIP upload and stops after the entire JSON body arrives. That includes extraction, source discovery, graph analysis, native snapshots and containers where needed, excerpts, cleanup, and serialization. Git fetch and checkout are timed separately. ZIP creation, browser layout, and server startup are outside the HTTP timer.

The server peak is the Node process's maximum RSS. Native peak is the container's cgroup `memory.peak`, which also accounts for charged file cache. These peaks measure different processes and may occur at different times. The Clang container serves both C and C++ in one run. JS/TS runs inside Node, so it has no separate container measurement.

| Workload | Primary language | Graph files | Pinned checkout (s) | HTTP pipeline (s) | Server peak (MiB) | Native peak (MiB) |
|---|---|---:|---:|---:|---:|---:|
| sindresorhus/p-limit | JavaScript | 5 | 1.58 | 1.00 | 329 | |
| unjs/ufo | TypeScript | 7 | 1.43 | 0.60 | 208 | |
| go-chi/chi | Go | 91 | 1.37 | 5.30 | 121 | 597 |
| pallets/itsdangerous | Python | 15 | 1.61 | 9.32 | 109 | 100 |
| stleary/JSON-java | Java | 86 | 1.56 | 6.37 | 180 | 261 |
| benhoyt/inih | C and C++ | 14 | 1.61 | 2.23 | 110 | 132 |
| Synthetic workspace | TypeScript | 2,000 | | 3.39 | 350 | |

The synthetic ZIP holds 2,000 TypeScript modules and one `tsconfig.json`. It produces 1,900 file dependency edges and 1,900 call edges. Every row returned the expected graph counts. Go, Java, and Clang reported partial coverage. These single-run figures describe the listed workloads and depend on machine load and cache state.

## Current limits

| Limit | What happens when exceeded |
|---|---|
| 5,000 entries (`MAX_FILE_COUNT`) | The API returns HTTP 413. For ZIPs, the count includes explicit directory entries. Git checks the recursive tree before checkout. |
| 50 MiB (`MAX_UPLOAD_SIZE`, bytes) | The API returns HTTP 413 if the compressed ZIP, expanded ZIP, or Git tree bytes exceed the limit. The Git pack has its own check at twice this limit. |
| 90 nodes and 260 edges | The directory overview applies the caps after aggregation. It keeps the current map when an expansion exceeds a cap and offers folder or file scope. The Files and Functions views show a status when their projection omits results. Search and evidence still use the full returned graph. |

## Reproduce

Build core and use the trusted local `cockpit-direct:dev` image from the same checkout. On a cgroup v2 Docker engine, run these PowerShell commands from the repository root.

```powershell
npm -w core run build
docker build --pull=false --file server/scripts/performance.Dockerfile --tag cockpit-direct:performance server/scripts
$env:COCKPIT_ANALYZER_IMAGE = (docker image inspect cockpit-direct:performance --format '{{.Id}}').Trim()
node server/scripts/measure-performance.js
```

The profiling image wraps the existing analyzers to read the container peak before exit. Use the usual analyzer image when starting Cockpit.

## Bottlenecks to investigate

- Python had the slowest HTTP pipeline despite only 15 graph files. Time container startup, snapshot copying, and Python analysis separately before deciding where to optimize.
- Go had the highest native peak at 597 MiB. Measure cold package loading separately before tuning the Go memory budget.

## Directory overview layout

Measured in headless Chromium at 1450 by 940 on the Windows machine above. Each workload used three fresh browser pages and an actual analysis response. Layout time runs from sending the graph to the ELK worker through its reply. Render time runs from the reply through the first subsequent Cytoscape render. Upload, analysis, and navigation time are outside these figures.

| Workload | View | Visible nodes / edges | Median layout (ms) | Median render (ms) |
|---|---|---:|---:|---:|
| go-chi/chi, largest corpus workspace by file count (91 files) | Collapsed | 13 / 1 | 152.5 | 9.8 |
| go-chi/chi | `_examples` expanded | 25 / 1 | 149.5 | 8.0 |
| 2,000-file workspace | Collapsed | 1 / 0 | 141.8 | 3.9 |
| 2,000-file workspace | One 20-file folder in focus | 21 / 19 | 175.3 | 12.4 |

Chromium advanced 7 to 12 animation frames while the worker was pending. Both expanded cases rendered a compound folder. To reproduce after building the client, set `COCKPIT_OVERVIEW_BENCHMARK=1` and configure a pinned native analyzer image for the pinned Go workspace. Run `node --test --test-name-pattern 'measure the pinned' client/test/explorer.test.mjs` from the repository root.

## Graph query time

Measured on the machine above using the complete indexes from actual analysis results. Each median uses 1,000 queries after 200 warm-up calls. Path finder includes heuristic edges. Impact uses all depths. Timings cover traversal and result construction. Analysis, indexing, layout, and rendering are outside these measurements.

| Workload | Graph | Shortest path (hops) | Impact (nodes) | Median path (µs) | Median impact (µs) |
|---|---|---:|---:|---:|---:|
| go-chi/chi (91 files) | Files | 1 | 6 | 2.6 | 3.3 |
| go-chi/chi | Calls | 1 | 25 | 2.2 | 13.5 |
| Synthetic (2,000 files) | Files | 19 | 19 | 22.4 | 8.1 |
| Synthetic | Calls | 19 | 19 | 21.2 | 3.9 |

The Go benchmark uses the first indexed edge in each graph. The synthetic project has 100 independent 20-file chains. The benchmark traverses one complete chain. These measurements describe the selected endpoints. Set `COCKPIT_ANALYZER_IMAGE` to a pinned native analyzer image, run `npm -w core run build`, then run `npm -w core exec -- tsx ../server/scripts/measure-queries.js`.
