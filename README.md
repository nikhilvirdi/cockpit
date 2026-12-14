# Cockpit

Cockpit turns source code into interactive dependency graphs with links to the code behind each connection.

[![Checks](https://github.com/nikhilvirdi/cockpit/actions/workflows/checks.yml/badge.svg)](https://github.com/nikhilvirdi/cockpit/actions/workflows/checks.yml)

## Screenshots

![Directory overview with grouped files and dependencies](docs/images/overview.jpg)

[Evidence inspector](docs/images/evidence.jpg) · [Path finder](docs/images/path-finder.jpg) · [Impact view](docs/images/impact.jpg) · [Language coverage](docs/images/coverage.jpg) · [Short walkthrough (GIF)](docs/images/walkthrough.gif)

## What it does

- **What depends on this?** Find files and functions that use a target, directly or through other dependencies.
- **What does this depend on?** Follow imports, includes, package links, and calls across directories.
- **Why is this connection here?** Open the source location and see whether the analyzer resolved the relationship or inferred it heuristically.

## Quick start for JavaScript and TypeScript

Install [Node.js](https://nodejs.org/) using the version in [.nvmrc](.nvmrc). Install Git if you want Cockpit to fetch public GitHub repositories. Open a terminal in the Cockpit checkout.

If backend port `4000` is busy, choose a free port and set the same `PORT` in both terminals before starting either service. For example, set `$env:PORT = '4001'` in PowerShell or `export PORT=4001` in Bash or Zsh.

```sh
npm ci
npm run build
npm run start:server:production
```

Leave the backend running. Start the frontend from another terminal in the same checkout.

```sh
npm run dev:client
```

Open the **Local** URL Vite prints, normally `http://localhost:5173/`. Vite selects another port if its default is busy. Keep both terminals open. Choose **Local folder**, then **Select folder** and open your project or the [included TypeScript sample](core/test/fixtures/analysis-project). When analysis finishes, choose **Files** to see the individual dependencies or expand a directory in **Overview**. Choose **Examples** to open a saved analysis. Docker is optional for this quick start.

## Quick start with Docker

Start Docker with a Linux engine. On Windows, use Docker Desktop in Linux-container mode. Build the trusted Cockpit analyzer image from the repository root.

```sh
npm -w server run prepare:native
```

Copy the image ID printed on the final line. Set it in the terminal where you start the backend. Replace the quoted placeholder with the whole ID, including `sha256:`.

PowerShell

```powershell
$env:COCKPIT_ANALYZER_IMAGE = '<image ID>'
npm run start:server:production
```

Bash or Zsh

```sh
export COCKPIT_ANALYZER_IMAGE='<image ID>'
npm run start:server:production
```

Stop any previously running Cockpit backend before restarting it with the new setting. Keep the frontend running, or start it with `npm run dev:client`. Native analyzers handle Python, Go, Java, C, and C++.

## How to use it

- **Analyze.** Paste a public GitHub repository URL or select a local folder. For a private repository, use a local checkout.
- **Overview.** Expand a directory to see finer-grained dependencies. Select a connection to inspect the file edges it represents. **Start here** lists highly connected files, explicit entry points, and cycles.
- **Evidence.** Choose **Files** or **Functions** to inspect individual relationships. GitHub evidence can open the analyzed revision. Local evidence uses repository-relative locations.
- **Path finder.** Choose **Find path**, then search for and select a **From** file and a **To** file. In p-limit, try `index.test-d.ts` to `index.js` with **Include heuristic edges** enabled. In Functions view, select callables.
- **Impact.** Select a file or callable and open **Impact** to see its direct or transitive dependents.
- **Snapshots and examples.** Export **Snapshot JSON** to reopen the analysis offline. Use **Import snapshot** or pick a precomputed result under **Examples**. Screenshots and graph exports are separate from saved analyses. [Snapshot format](docs/SNAPSHOTS.md) · [Gallery examples](docs/EXAMPLES.md)

## How it works

```mermaid
flowchart LR
    input["Public GitHub repository or local folder"] --> server["Express acquisition and validation"]
    server --> core["Core source discovery"]
    core --> js["JavaScript and TypeScript worker"]
    core --> native["Offline Linux analyzer containers"]
    js --> normalized["Normalized graph, evidence and coverage"]
    native --> normalized
    normalized --> client["React and Cytoscape"]
    snapshot["Saved snapshot or gallery example"] --> client
    client --> layout["ELK layout worker"]
```

Core owns graph construction and queries. The server acquires source and runs the analyzers. The browser renders the result and performs queries locally. [Architecture](ARCHITECTURE.md) · [Design decisions](docs/DECISIONS.md)

## Supported languages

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

Stable identifies the established analysis paths. Experimental identifies paths that are more sensitive to build metadata, classpaths, and compiler configuration. Use the coverage panel to check which files were verified in a particular analysis.

## Verification

**Resolved-only headline.** Cockpit matched 2,964 of 3,396 Madge pairs (87.3%) in the pinned NestJS comparison. A separate 432 heuristic pairs matched through root path aliases. Madge read the same aliases, so those matches do not independently verify the heuristic targets.

| Repository | Reference | Resolved pairs shared | Heuristic pairs shared |
|---|---|---:|---:|
| p-limit | Madge | 1 of 3 | 2 |
| ufo | Madge | 17 of 17 | 0 |
| chi | `go list -deps` | 1 of 1 | 0 |

Madge compares file dependencies between selected source files. The Go comparison deduplicates file relationships into local package pairs. These checks do not measure call-edge accuracy.

The [pinned repository corpus](server/test/corpus.json) checks file and edge counts, coverage, and applicable reference comparisons. Prepare the native image, leave `COCKPIT_ANALYZER_IMAGE` set in the shell, and run `npm -w server run test:corpus`. To repeat the NestJS comparison, check out `f4ec6fd9ff3881a2d8cc724b1c99de6be27048d3` in a separate directory and pass its absolute path to `node server/scripts/check-corpus.js --nestjs <checkout>`.

## Performance and memory

In Windows measurements, the pinned NestJS workspace took about 48 to 50 seconds for the analysis pipeline before browser layout. A separate profile put peak Node memory near 1.2 GiB and warm Chromium JavaScript heap near 235 MiB. Allow additional memory for the operating system, the browser process, and any running native analyzers. The default native configuration permits two concurrent containers at 1 GiB each. Small fixture results are not a sizing guide for a large monorepo.

Start with **Overview** on large results. It groups directories before drawing the graph, and search and queries continue to use the full analysis when the canvas reaches its limits.

## Limitations

- Large Python and Java projects can exhaust analysis budgets. The SQLAlchemy and Guava measurements recovered structure while leaving much of semantic analysis unfinished. The coverage panel shows the gaps.
- Go runs offline. Vendor dependencies into the local module or workspace before analysis when it needs third-party modules.
- C and C++ need a matching `compile_commands.json` for stronger include and call evidence. Without it, fallback settings can leave translation units unverified.
- A heuristic edge is an inferred relationship. Unresolved sites do not become graph edges. Inspect the evidence and coverage before drawing conclusions.
- Stored excerpts are capped at 480 UTF-16 code units per range and 512 KiB per result. The source location can still be available after the excerpt budget is exhausted. Snapshot input has a 32 MiB limit.
- Analysis time and memory vary with workspace shape, the toolchain, and host load. Large monorepos can take much longer than small examples.

## Security model

The backend listens on loopback by default. Cockpit validates repository URLs and archives and treats source as data. Native tools run in unprivileged Linux containers with no network, a read-only source mount, and resource limits. JavaScript and TypeScript use a worker with the backend's host privileges. Saved snapshots can contain source excerpts. [Security and reporting](SECURITY.md)

## Development

| Command | Use |
|---|---|
| `npm run build` | Build core and the standard client. |
| `npm run lint` | Lint the client and its tests. |
| `npm test` | Run core, server, and client unit suites. |
| `npm run test:core` | Run the core suite. |
| `npm run test:browser` | Run Chromium tests against the standard client build. |
| `npm run build:demo` | Build the static client in `client/dist-demo`. |
| `npm run test:demo` | Build and test the demo under a project subpath. |
| `npm run snapshots:build` | Generate the gallery with a configured native image. |

Install test Chromium with `npx playwright install chromium`. The default suites omit Docker and live network cases. See the [development guide](docs/DEVELOPMENT.md) for extended tests and workspace commands.

`client/` contains the browser app. `core/` owns graph construction and queries. `server/` contains ingestion and tooling, including `server/analyzers/`. `scripts/` contains repository-level utilities.

## License and third-party notices

A license for Cockpit is pending. Gallery snapshots retain their upstream attribution and license terms. [Third-party notices](THIRD_PARTY_NOTICES.md)
