## Cockpit

An interactive dependency explorer for JavaScript, TypeScript, Python, Go, Java, C, and C++. Analyze a public GitHub repository or local project folder to explore file and package dependencies and function calls with source evidence.

### What It Does

- **File Dependency Graph:** Explore imports and other language-specific module dependencies across the whole project.
- **Function Dependency Graph:** Start from a file or search for a function, then expand callers and callees across folders.
- **Dependency Inspection:** Inspect symbol references on file dependencies or open a resolved call to see each call site, target declaration, and available overload evidence. Source excerpts use syntax highlighting matched to the current theme.
- **Third-party Imports:** The file inspector identifies external packages using JavaScript and Python dependency declarations, Go module metadata, and trusted Java classpath types. Each entry points to the original import.
- **Analysis Coverage:** The file inspector identifies unresolved imports and includes and shows the build configuration behind resolved dependencies. The coverage panel lists skipped paths.
- **Focused Navigation:** Search across the analyzed repository, switch between files and functions, and follow relationships without reanalyzing the source.
- **Circular Dependencies:** Cycles in the resolved file graph get flagged and highlighted.
- **Graph Export:** Download SVG or PNG for the selected neighborhood or the full file or function graph, including nodes outside the visible canvas.

### How It Works

Cockpit uses the TypeScript compiler for JavaScript and TypeScript. Python, Go, Java, C, and C++ use direct language analyzers in an isolated Linux container. Cytoscape.js renders both graph views, with ELK arranging them in a browser worker.

### Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, TypeScript, Vite |
| Graph Visualization | Cytoscape.js, ELK |
| Backend | Node.js, Express |
| Repository & Folder Input | Git, JSZip, Multer, yauzl |
| Code Analysis | ts-morph, TypeScript compiler, Python ast and Jedi, go/packages and go/types, JavaParser Symbol Solver, Clang LibTooling |
| Monorepo | npm workspaces |

### Language Support

| Language | Toolchain | Verified analysis |
|---|---|---|
| JavaScript and TypeScript | ts-morph 25.0.1 and TypeScript 5.7 | Local ESM and CommonJS dependencies, callable relationships and overload evidence |
| Python | CPython 3.13, Jedi 0.19.2 | Relative and absolute imports, local functions, aliases, recursion, and conservative constructor resolution |
| Go | Go 1.27.4, x/tools 0.52.0 | Package imports, nested module replacements, direct functions and concrete methods |
| Java | JDK 21, JavaParser and JavaSymbolSolver 3.27.1 | Imports and references, overloads, constructors, static and final methods |
| C and C++ | Clang LibTooling 19.1.7 | Compiler-resolved includes, direct calls, namespaces, templates and constructors |

Run `npm ci`. Use Node.js 20.19+ on the 20.x line or Node.js 22.12 or later, and install Git for public repository ingestion.

#### Start the development backend

Start Docker with a Linux engine. On Windows, use Docker Desktop in Linux-container mode. The same backend command works on Windows, macOS, and Linux.

```sh
npm run start:server
```

The launcher builds core, checks Docker, and builds `cockpit-direct:dev` from this checkout’s trusted `server/analyzers` directory when the image is missing or its source fingerprint changes. It resolves the local image SHA-256 ID, sets `COCKPIT_ANALYZER_IMAGE` for the backend, and checks readiness before listening. Run `npm run dev:client` in a second terminal.

#### Start the production backend

Run `npm run build`, provision a trusted Cockpit analyzer image in the Docker engine used by the server, and set `COCKPIT_ANALYZER_IMAGE` in the service environment to the local `sha256:…` image ID or a locally available `name@sha256:…` digest. Start the service with `npm run start:server:production`. The production command requires a compatible local image and exits before listening if it cannot verify readiness. Image provisioning is an operator responsibility.

`npm run build` builds core and the web client. Serve `client/dist` and route `/api` on the same origin to the backend. Analysis accepts two concurrent requests. The defaults are 5,000 entries (`MAX_FILE_COUNT`) and 50 MiB (`MAX_UPLOAD_SIZE`, in bytes). The byte limit applies to both the uploaded ZIP and its expanded contents, and to the Git tree before checkout. ZIP extraction streams one entry at a time and accepts paths up to 64 components deep. Git acquisition defaults to 60 seconds (`GIT_CLONE_TIMEOUT_MS`, in milliseconds) and caps the downloaded pack at twice the configured byte limit.

`npm test` runs the core, server, and client unit suites. Build the app and install Chromium with `npx playwright install chromium` before running `npm run test:browser`. Set `COCKPIT_LIVE_GITHUB=1` for the live GitHub browser test. A pinned, ready analyzer image enables the live native checks through `COCKPIT_TEST_ANALYZER_IMAGE` for server tests and `COCKPIT_ANALYZER_IMAGE` for browser tests.

`GET /api/health` checks HTTP liveness. `GET /api/health/native` returns `200` for a ready native runtime or `503` with a diagnostic code and message. A bounded, cached smoke test runs the image’s built-in fixtures for Python, Go, Java, C, and C++ in isolation. Rebuild existing analyzer images to include the self-test.

Both ingestion routes run the tools for the languages present. If a tool fails during analysis, Cockpit preserves evidence from the other analyzers and reports the affected coverage. Analysis runs offline in a read-only source snapshot with bounded scratch space, output, process count, CPU, memory, and execution time.

- Python uses project source and the trusted image's interpreter. It reads declarative source roots from setuptools, Poetry, and Pyright settings in `pyproject.toml`, `setup.cfg`, or `pyrightconfig.json`. Dynamic attributes and uncertain dispatch stay unresolved.
- Go loads workspace member modules together and respects checked-in module files and local replacements. Missing offline modules, CGO and external package drivers can limit coverage.
- Java indexes package-qualified declarations across the repository. It reads Maven source and test directories and literal Gradle `sourceSets.main.java` and `sourceSets.test.java` directory settings. It resolves against project source, JDK types and trusted JARs supplied in `/opt/cockpit/classpath` in a derived image. Maven and Gradle builds and dependency downloads are outside the analysis.
- Clang reads compilation databases below the project root, including nested build folders such as `build/debug/`. It supports language and standard options, macros, and workspace-local include paths. Use portable relative paths or paths rooted at `/workspace`. For a database in a build subdirectory, Cockpit can also relocate Unix paths when the recorded working directory ends in that subdirectory. Without matching metadata, Cockpit uses Clang defaults and reports partial coverage. Conflicting targets at the same call site are reported as ambiguous.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the result protocol and trust boundary.
