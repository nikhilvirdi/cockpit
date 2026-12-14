# Cockpit

An interactive dependency explorer for JavaScript, TypeScript, Python, Go, Java, C, and C++. Analyze a public GitHub repository or local project folder to explore file and package dependencies and function calls with source evidence.

## What it does

- **File dependency graph.** Explore imports and other language-specific module dependencies across the whole project.
- **Function dependency graph.** Start from a file or search for a function, then expand callers and callees across folders.
- **Dependency inspection.** Inspect symbol references on file dependencies or open a resolved call to see each call site, target declaration, and available overload evidence. Source excerpts use syntax highlighting matched to the current theme.
- **Third-party imports.** The file inspector identifies external packages using JavaScript and Python dependency declarations, Go module metadata, and trusted Java classpath types. Each entry points to the original import.
- **Analysis coverage.** The file inspector identifies unresolved imports and includes and shows the build configuration behind resolved dependencies. The coverage panel lists skipped paths.
- **Focused navigation.** Search across the analyzed repository, switch between files and functions, and follow relationships without reanalyzing the source.
- **Circular dependencies.** Cycles in the resolved file graph get flagged and highlighted.
- **Graph export.** Download SVG or PNG for the selected neighborhood or the full file or function graph, including nodes outside the visible canvas.

## How it works

Cockpit uses the TypeScript compiler for JavaScript and TypeScript. Python, Go, Java, C, and C++ use direct language analyzers in an isolated Linux container. Cytoscape.js renders both graph views, with ELK arranging them in a browser worker.

## Technology stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Graph visualization | Cytoscape.js, ELK |
| Backend | Node.js, Express |
| Repository and folder input | Git, JSZip, Multer, yauzl |
| Code analysis | ts-morph, TypeScript compiler, Python ast and Jedi, go/packages and go/types, JavaParser Symbol Solver, Clang LibTooling |
| Monorepo | npm workspaces |

## Language support

| Language | Toolchain | Verified analysis |
|---|---|---|
| JavaScript and TypeScript | ts-morph 25.0.1 and TypeScript 5.7 | Local ESM and CommonJS dependencies, callable relationships and overload evidence |
| Python | CPython 3.13, Jedi 0.19.2 | Relative and absolute imports, local functions, aliases, recursion, and conservative constructor resolution |
| Go | Go 1.27.4, x/tools 0.52.0 | Package imports, nested module replacements, direct functions and concrete methods |
| Java | JDK 21, JavaParser and JavaSymbolSolver 3.27.1 | Imports and references, overloads, constructors, static and final methods |
| C and C++ | Clang LibTooling 19.1.7 | Compiler-resolved includes, direct calls, namespaces, templates and constructors |

### Analysis fidelity

Experimental analysis is sensitive to project setup. C/C++ results depend on a matching compilation database and workspace-local headers, and Java results depend on available source roots and classpath types.

<!-- cockpit-language-tiers -->
| Language | Tier |
|---|---|
| JavaScript | Stable |
| TypeScript | Stable |
| Python | Stable |
| Go | Stable |
| Java | Experimental |
| C | Experimental |
| C++ | Experimental |
<!-- /cockpit-language-tiers -->

The tiers describe each analysis path. Coverage in the app describes the result for the selected workspace.

Use Node.js 24 (see [.nvmrc](.nvmrc)) and install Git for public repository ingestion. Run `npm ci` at the repository root.

### Start the development backend

JS/TS analysis needs Node.js and Git for GitHub inputs. The development backend starts without Docker on Windows, macOS, and Linux.

```sh
npm run start:server
```

Run `npm run dev:client` in a second terminal.

Analysis opens the directory overview. Click a folder to expand or collapse it. Click a weighted link to inspect its underlying file dependencies. The Start here panel links to the files with the most dependents, explicit entry points, and the largest dependency cycle. [Entry-point rules](ARCHITECTURE.md#start-here)

Use **Snapshot JSON** in the export menu to save an analysis and **Import snapshot** to reopen it. **Examples** opens precomputed snapshots from the frontend. [Snapshot format](docs/SNAPSHOTS.md), [Example gallery](docs/EXAMPLES.md), [Third-party notices](THIRD_PARTY_NOTICES.md)

For native analysis, start Docker with a Linux engine and run `npm -w @cockpit/server run prepare:native` to build or reuse the trusted development image. Set `COCKPIT_ANALYZER_IMAGE` to the printed `sha256:` ID in the backend environment and start the backend. On Windows, use Docker Desktop in Linux-container mode.

### Start the production backend

Run `npm run build` and start the service with `npm run start:server:production`. For native analysis, provision a trusted Cockpit analyzer image in the service's Docker engine and set `COCKPIT_ANALYZER_IMAGE` to the local `sha256:…` image ID or a locally available `name@sha256:…` digest. Image provisioning is an operator responsibility.

`npm run build` builds core and the web client. Serve `client/dist` and route `/api` on the same origin to the backend. The backend listens on `127.0.0.1:4000` by default. Set `HOST` and `PORT` to change the listener, and set `CORS_ORIGIN` only for a separate trusted frontend. The HTTP request intake deadline is 60 seconds and the analysis pipeline deadline is five minutes. Analysis accepts two concurrent requests. The defaults are 5,000 entries (`MAX_FILE_COUNT`) and 50 MiB (`MAX_UPLOAD_SIZE`, in bytes). The byte limit applies to both the uploaded ZIP and its expanded contents, and to the Git tree before checkout. ZIP extraction streams one entry at a time and accepts paths up to 64 components deep. Git acquisition defaults to 60 seconds (`GIT_CLONE_TIMEOUT_MS`, in milliseconds) and caps the downloaded pack at twice the configured byte limit.

`npm test` runs the core, server, and client unit suites. Build the app and install Chromium with `npx playwright install chromium` before running `npm run test:browser`. Set `COCKPIT_LIVE_GITHUB=1` for the live GitHub browser test. A pinned, ready analyzer image enables the live native checks through `COCKPIT_TEST_ANALYZER_IMAGE` for server tests and `COCKPIT_ANALYZER_IMAGE` for browser tests.

`GET /api/health` checks HTTP liveness. The optional `GET /api/health/native` runs a bounded smoke test for Python, Go, Java, C, and C++ and reports `200` or a `503` diagnostic. Its results are cached. Analysis requests only check the Docker engine and local image when they need a native tool. Concurrent checks share the result. Successful checks are reused for 60 seconds and failed checks for 5 seconds.

Both ingestion routes discover languages before starting their tools. Native runtime failures include a specific cause in each affected language's coverage, while Cockpit preserves available JS/TS and other analyzer results. Native analysis runs offline in a read-only source snapshot with bounded scratch space, output, process count, CPU, memory, and execution time.

Language coverage shows discovered, excluded, verified and skipped file counts. The verification denominator excludes deliberately excluded files. Verification requires a completed symbol pass without a known file-level resolution failure. Unresolved dynamic dispatch stays in its own call diagnostics. A language fails if its analyzer fails or verifies no files. It is partial below 95 percent verified or with any non-excluded skips. The browser flags failures and languages with at least 20 eligible files and no edges. Unverified files may still contribute individually supported relationships.

- Python uses project source and the trusted image's interpreter. It reads declarative source roots from setuptools, Poetry, and Pyright settings in `pyproject.toml`, `setup.cfg`, or `pyrightconfig.json`. Dynamic attributes and uncertain dispatch stay unresolved.
- Go loads workspace member modules together and respects checked-in module files and local replacements. Run `go mod vendor` before selecting a local module folder, or `go work vendor` at a workspace root, to supply third-party dependencies to offline analysis. Vendored files count toward the same 5,000-entry and 50 MiB ingestion limits. Build tags, generated sources, platform differences, disabled CGO and type errors can still limit coverage. The coverage panel reports concrete targets among inspected call sites and also keeps the verified file count.
- Java indexes package-qualified declarations across the repository. It reads Maven source and test directories and literal Gradle `sourceSets.main.java` and `sourceSets.test.java` directory settings. It resolves against project source, JDK types and trusted JARs supplied in `/opt/cockpit/classpath` in a derived image. Maven and Gradle builds and dependency downloads are outside the analysis.
- Clang reads compilation databases below the project root, including nested build folders such as `build/debug/`. It supports language and standard options, macros, and workspace-local include paths. Use portable relative paths or paths rooted at `/workspace`. For a database in a build subdirectory, Cockpit can also relocate Unix paths when the recorded working directory ends in that subdirectory. Without matching metadata, Cockpit uses Clang defaults and reports partial coverage. Conflicting targets at the same call site are reported as ambiguous.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the result protocol and trust boundary.

## Security

GitHub acquisition accepts public `https://github.com/owner/repo` URLs. It isolates Git configuration and disables redirects, hooks, filesystem monitors, submodule recursion, Git LFS filters, and credential prompts. Only HTTPS transport is enabled. Checkout and analysis do not run project builds or scripts. URL tests cover rejected hosts, schemes, userinfo, and paths.

Analyzer containers have no network, use a read-only root and source mount, and run as an unprivileged user. Set `ANALYZER_MEMORY_MIB` (default `1024`, with no additional swap), `ANALYZER_CPUS` (default `2`), `ANALYZER_PIDS_LIMIT` (default `128`), and `ANALYZER_TIMEOUT_MS` (default `45000`) in the server environment. Exceeding a container deadline triggers forced removal. The native health check uses a shorter deadline. See [Security](SECURITY.md) for the trust model and reporting.

Native analyzers share `ANALYZER_CONCURRENCY` slots across both analysis requests. The default is two, and operators can lower it to one. With default memory limits, concurrent analyzer containers can use up to 2 GiB combined. `COCKPIT_SEMANTIC_MIN_MS` and `COCKPIT_SEMANTIC_MAX_MS` bound the source-count-scaled budgets. The defaults are 16 seconds minimum and 30 seconds maximum for Python and Java, or 34 seconds maximum for Go and Clang. `COCKPIT_SEMANTIC_FILE_MS` caps an individual Python or Java semantic pass, with a default of four seconds. The enclosing container deadline still applies. The coverage panel reports retained structure separately from semantic analysis and gives the stop reason when available.

## Public repository corpus

Set `COCKPIT_ANALYZER_IMAGE` to a pinned image for this checkout, run `npm -w core run build`, then run `npm -w @cockpit/server run test:corpus`. The check fetches the exact commits below, reports the graph and reference counts, and fails if an expected result drifts. The fixture preserves the original baseline separately from current expectations. File counts exclude package nodes. Dependency and call counts count distinct graph edges, including call edges with multiple sites. `-- --inspect` prints results without checking expectations.

| Repository | Pinned commit | Baseline files / dependencies / calls | Reference agreement |
|---|---|---|---|
| sindresorhus/p-limit | `a8a6fbec4e0e866d6d779b10889bb4f5567e70eb` | 5 / 4 / 34 | Madge 3 shared of 4 Cockpit and 3 reference edges |
| unjs/ufo | `f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6` | 22 / 31 / 161 | Madge 31 shared of 31 on both sides |
| go-chi/chi | `7a71d40988a63728d8a700c0667325ed29fd3933` | 91 / 6 / 127 | `go list -deps` 1 shared project package pair of 1 on both sides |
| pallets/itsdangerous | `672971d66a2ef9f85151e53283113f33d642dabd` | 15 / 36 / 38 | Count regression only |
| stleary/JSON-java | `66163bfe4b14afbef54b4cc0512c7693b384aca1` | 86 / 235 / 1724 | Count regression only |
| benhoyt/inih | `523093ea012a3591550a676f9d811557a1243ee0` | 14 / 13 / 22 | Count regression only |

Madge 8.0.0 compares edges between Cockpit's analyzed JS/TS files. In p-limit it resolves `index.test-d.ts`'s `./index.js` import to the declaration file `index.d.ts`. Cockpit tracks the implementation file `index.js` in its source graph, which accounts for the extra edge. The Go comparison deduplicates file-to-package edges into package pairs and compares workspace packages only. `go/packages` and `go list` share Go tooling. These comparisons do not validate call edges or claims of exhaustive coverage.


TypeScript discovery uses `files`, `include`, `exclude`, inherited settings, and project references. The closest project controls selection. Projects without a configuration use file extensions.

## npm scripts

Run commands at the repository root. The root [environment template](.env.example) lists configuration defaults. Pass settings through the process environment.

| Command | Purpose |
|---|---|
| `npm run build` | Build the analysis core and production frontend. |
| `npm run lint` | Lint frontend sources and tests. |
| `npm test` | Build core and run the core, server and client suites. |
| `npm run test:core` | Run the core suite. |
| `npm run test:browser` | Build core and run the Playwright tests against the built frontend. |
| `npm run snapshots:build` | Generate the example gallery from the pinned repositories. |
| `npm run start:server` | Build core and start the development backend. |
| `npm run start:server:production` | Start the backend using existing build output. |
| `npm run dev:client` | Start Vite with the local API proxy. |

Workspace commands run with `npm run <script> -w <workspace>`.

- `core`: `build` compiles the library, `test` runs fixtures, and `test:run` analyzes a supplied project path. Pass the path after `--` and use `--output` to save the graph.
- `server`: `dev` calls `predev` to build core before startup, `start` serves existing build output, `prepare:native` builds or locates the development analyzer image, `test` runs server tests, and `test:corpus` checks pinned public repositories.
- `client`: `dev` serves the frontend, `build` compiles and bundles it, `lint` runs Oxlint, `test` runs unit tests, `test:browser` runs browser integration tests, and `preview` serves the built frontend locally.
