<div align="center">
  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/cockpit-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/images/cockpit-light.svg">
      <img src="docs/images/cockpit-light.svg" width="240" alt="Cockpit">
    </picture>
  </p>
  <p><sub><strong>Trace what a change could touch.</strong></sub></p>
  <p>
    <a href="https://github.com/nikhilvirdi/cockpit/actions/workflows/checks.yml?query=branch%3Amain"><img src="https://github.com/nikhilvirdi/cockpit/actions/workflows/checks.yml/badge.svg?branch=main" alt="Checks on main"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2563eb?style=flat-square" alt="MIT license"></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/TypeScript-334155?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/React-334155?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React">
    <img src="https://img.shields.io/badge/Vite-334155?style=flat-square&amp;logo=vite&amp;logoColor=white" alt="Vite">
    <img src="https://img.shields.io/badge/Node.js-334155?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js">
    <img src="https://img.shields.io/badge/Express-334155?style=flat-square&amp;logo=express&amp;logoColor=white" alt="Express">
    <img src="https://img.shields.io/badge/Cytoscape.js-334155?style=flat-square" alt="Cytoscape.js">
    <img src="https://img.shields.io/badge/ELK-334155?style=flat-square" alt="ELK">
    <img src="https://img.shields.io/badge/Shiki-334155?style=flat-square" alt="Shiki">
  </p>
  <p>
    <img src="https://img.shields.io/badge/ts--morph-334155?style=flat-square" alt="ts-morph">
    <img src="https://img.shields.io/badge/Jedi-334155?style=flat-square" alt="Jedi">
    <img src="https://img.shields.io/badge/go%2Fpackages-334155?style=flat-square&amp;logo=go&amp;logoColor=white" alt="go/packages">
    <img src="https://img.shields.io/badge/JavaParser-334155?style=flat-square" alt="JavaParser">
    <img src="https://img.shields.io/badge/Clang%20LibTooling-334155?style=flat-square&amp;logo=llvm&amp;logoColor=white" alt="Clang LibTooling">
  </p>
  <p>
    <img src="https://img.shields.io/badge/Docker-334155?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker">
    <img src="https://img.shields.io/badge/Playwright-334155?style=flat-square" alt="Playwright">
    <img src="https://img.shields.io/badge/GitHub%20Actions-334155?style=flat-square&amp;logo=githubactions&amp;logoColor=white" alt="GitHub Actions">
  </p>
</div>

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
- **Snapshots and examples.** Export **Snapshot JSON** to reopen the analysis offline. Use **Import snapshot** or pick a precomputed result under **Examples**. Screenshots and graph exports are separate from saved analyses. [Snapshot format](docs/snapshot-format.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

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

The browser filters local folders and sends a ZIP. Express validates the archive or acquires the requested Git revision. Core discovers supported files and normalizes analyzer results. The browser runs graph queries locally and uses Cytoscape for rendering. Importing a snapshot or opening a gallery example bypasses acquisition and analysis.

### Edges and evidence

| Kind | Direction and meaning |
|---|---|
| `import` | The importing file points to the imported file. |
| `include` | The including file points to a C or C++ header. |
| `package` | The importing file points to a local package when the language resolves an import at package granularity. |
| `call` | A caller points to its callee. Calls can be within one file or across files. |

A `resolved` edge has a target established by the language analyzer. A `heuristic` edge uses evidence such as conventional module paths or root aliases. Unresolved and ambiguous sites appear in coverage or inspection details. Calls represent static relationships. Impact follows edges in reverse to find dependents.

### Languages and coverage

Structural analysis discovers files, declarations, and dependencies visible from source. Semantic analysis verifies bindings and call targets with a compiler or language tool. Python and Java can return structure and completed semantic results when their budget expires. The coverage panel shows what was examined in each language.

<!-- cockpit-language-tiers -->
| Language | Tier | Tool and evidence |
| --- | --- | --- |
| JavaScript | Stable | TypeScript compiler via ts-morph for imports, references, and calls. |
| TypeScript | Stable | TypeScript compiler via ts-morph with project configuration and path aliases. |
| Python | Stable | Python AST for structure and Jedi for project-aware resolution. |
| Go | Stable | Go parser, packages, and types for package imports and calls. |
| Java | Experimental | JDK parser for structure, JavaParser and JavaSymbolSolver for resolution. |
| C | Experimental | Clang LibTooling for includes and semantic AST evidence. |
| C++ | Experimental | Clang LibTooling for includes, declarations, and calls. |
<!-- /cockpit-language-tiers -->

### Limits and isolation

| Resource | Default |
| --- | --- |
| Supported source | 50 MiB for source and recognized configuration after directory exclusions and binary filtering. Set `MAX_UPLOAD_SIZE` to change this limit. |
| Raw acquisition | 100 MiB each for the Git pack, working copy, ZIP upload, and ZIP extraction. Set `MAX_RAW_SOURCE_BYTES` to change this separate limit. A request can include up to 64 KiB of multipart framing beyond the ZIP upload cap. |
| Entry count | 5,000 entries per Git tree or ZIP. Local folder uploads filter unsupported paths before bundling. |
| Timing | 60 seconds for Git acquisition or HTTP intake, 5 minutes for analysis. |
| Native analyzer | Two concurrent containers, 1 GiB of memory per container, and 45 seconds per run. |
| Snapshot | 32 MiB per import. Stored excerpts are capped at 480 UTF-16 code units per range and 512 KiB per result. |

The backend listens on loopback by default. Native tools run offline in unprivileged Linux containers with read-only source. JavaScript and TypeScript run in a worker with the backend's host privileges. Saved snapshots can contain source excerpts. [Security and reporting](SECURITY.md)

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
- Analysis time and memory vary with workspace shape, the toolchain, and host load. Large monorepos can take much longer than small examples.

## Troubleshooting

| Message | What to do |
| --- | --- |
| The analysis server cannot be reached. | Run `npm run start:server:production` and check that Vite uses the same `PORT`. |
| The repository could not be opened. | Check the GitHub URL and repository visibility. Use a local folder for private code. |
| The repository exceeds the size limit. | Check the reported size and limit. Select a smaller folder or remove large inputs. |
| The analysis server is busy. | Wait a few seconds, then choose **Retry analysis**. |
| The native analyzer is unavailable. | Start Docker in Linux-container mode and configure the pinned analyzer image. |
| Analysis exceeded the time limit. | Retry with a smaller folder or a narrower portion of the repository. |
| The ZIP archive could not be read. | Select the source folder again or create a fresh ZIP with the source files. |
| The server could not complete the request. | Open **Details** and copy the request ID to locate the failure in the server log. |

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

Install test Chromium with `npx playwright install chromium`. The default suites omit Docker and live network cases. Set `COCKPIT_EXTENDED_TESTS=1` and the applicable settings in [.env.example](.env.example) to enable them.

`client/` contains the browser app. `core/` owns graph construction and queries. `server/` contains ingestion and tooling, including `server/analyzers/`. `scripts/` contains repository-level utilities.

## License

Cockpit is available under the [MIT license](LICENSE). Gallery snapshots retain their upstream attribution and license terms. [Third-party notices](THIRD_PARTY_NOTICES.md)
