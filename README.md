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
    <img src="https://img.shields.io/badge/TypeScript-2563eb?style=flat-square&amp;logo=typescript&amp;logoColor=white&amp;labelColor=555555" alt="TypeScript">
    <img src="https://img.shields.io/badge/React-2563eb?style=flat-square&amp;logo=react&amp;logoColor=white&amp;labelColor=555555" alt="React">
    <img src="https://img.shields.io/badge/Vite-2563eb?style=flat-square&amp;logo=vite&amp;logoColor=white&amp;labelColor=555555" alt="Vite">
    <img src="https://img.shields.io/badge/Node.js-2563eb?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white&amp;labelColor=555555" alt="Node.js">
    <img src="https://img.shields.io/badge/Express-2563eb?style=flat-square&amp;logo=express&amp;logoColor=white&amp;labelColor=555555" alt="Express">
    <img src="https://img.shields.io/badge/Graph-Cytoscape.js-2563eb?style=flat-square" alt="Cytoscape.js">
    <img src="https://img.shields.io/badge/Layout-ELK-2563eb?style=flat-square" alt="ELK">
    <img src="https://img.shields.io/badge/Syntax-Shiki-2563eb?style=flat-square" alt="Shiki">
  </p>
  <p>
    <img src="https://img.shields.io/badge/JS%2FTS-ts--morph-2563eb?style=flat-square" alt="ts-morph">
    <img src="https://img.shields.io/badge/Python-Jedi-2563eb?style=flat-square" alt="Jedi">
    <img src="https://img.shields.io/badge/go%2Fpackages-2563eb?style=flat-square&amp;logo=go&amp;logoColor=white&amp;labelColor=555555" alt="go/packages">
    <img src="https://img.shields.io/badge/Java-JavaParser-2563eb?style=flat-square" alt="JavaParser">
    <img src="https://img.shields.io/badge/Clang%20LibTooling-2563eb?style=flat-square&amp;logo=llvm&amp;logoColor=white&amp;labelColor=555555" alt="Clang LibTooling">
  </p>
  <p>
    <img src="https://img.shields.io/badge/Docker-2563eb?style=flat-square&amp;logo=docker&amp;logoColor=white&amp;labelColor=555555" alt="Docker">
    <img src="https://img.shields.io/badge/Tests-Playwright-2563eb?style=flat-square" alt="Playwright">
    <img src="https://img.shields.io/badge/GitHub%20Actions-2563eb?style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;labelColor=555555" alt="GitHub Actions">
  </p>
</div>

Cockpit turns source code into interactive dependency and call graphs. Point it at a public GitHub repository or a local folder to see what depends on what, why the relationship exists, and where to find the evidence in the source. When evidence is available, a connection points to the source location, such as an import, include, or call site.

The static demo opens saved Cockpit snapshots. New repository analysis is unavailable there.

Cockpit works across JavaScript, TypeScript, Python, Go, Java, C, and C++ in the same project. It starts with a directory-level map so large repositories stay readable, then lets you trace a path between two files, see which files or functions a change could affect, and save an analysis as a snapshot you can reopen without a server.

Cockpit marks relationships the analyzers can establish as resolved and draws inferred relationships differently as heuristic. When analysis is incomplete, coverage shows how many files were verified and why others were skipped.

<img src="docs/images/overview.jpg" width="800" alt="Cockpit overview of Student Information System with dependency arrows between the API, components, context, pages, and routes">

*Cockpit groups the frontend's file dependencies into directory connections in the [Student Information System analysis](https://github.com/nikhilvirdi/Student-Information-System/tree/440b74df861f9c023b0d108983392cf313eb1e0a).*

## What you can explore

**Path finder** traces a dependency route between two files or functions in the analyzed graph. Each hop shows how the relationship was established and opens its source evidence when available.

<img src="docs/images/path-finder.jpg" width="800" alt="A two-hop path from EnrollmentsPage.jsx through enrollments.js to axios.js, with both resolved imports listed">

*Two resolved imports connect the enrollments page to the shared Axios client.*

**Impact** follows incoming dependencies to show which files or functions could be affected by a change. It can show immediate dependents or follow the graph transitively.

<img src="docs/images/impact.jpg" width="800" alt="The impact graph and sidebar list 12 direct dependents of the shared axios.js client">

*The impact view identifies 12 modules that depend directly on the shared Axios client.*

<img src="docs/images/walkthrough.gif" width="800" alt="Animated walkthrough of the Student Information System analysis in Cockpit">

*The walkthrough moves from the directory overview to import evidence, dependency paths, impact, and coverage.*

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
    snapshot["Saved snapshot"] --> client
    client --> layout["ELK layout worker"]
```

The browser filters local folders and sends a ZIP. Express validates the archive or acquires the requested Git revision. Core discovers supported files and normalizes analyzer results. The browser runs graph queries locally and uses Cytoscape for rendering. Importing a [snapshot](docs/snapshot-format.md) bypasses acquisition and analysis.

### Edges and evidence

| Kind | Direction and meaning |
|---|---|
| `import` | The importing file points to the imported file. |
| `include` | The including file points to a C or C++ header. |
| `package` | The importing file points to a local package when the language resolves an import at package granularity. |
| `call` | A caller points to its callee. Calls can be within one file or across files. |

A `resolved` edge has a target established by the language analyzer. A `heuristic` edge uses evidence such as conventional module paths or root aliases. Unresolved and ambiguous sites appear in coverage or inspection details. Calls represent static relationships. Impact follows edges in reverse to find dependents.

<img src="docs/images/evidence.jpg" width="800" alt="The dependency inspector shows a resolved import from EnrollmentsPage.jsx to enrollments.js with source locations">

*The evidence inspector shows the source import that connects the enrollments page to its API module.*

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

<img src="docs/images/coverage.jpg" width="800" alt="The JavaScript coverage panel shows verified files, configuration exclusions, and files with unresolved symbols">

*The coverage panel distinguishes configuration exclusions from unresolved symbols in the Student Information System analysis.*

### Limits and isolation

| Resource | Default |
| --- | --- |
| Supported source | 50 MiB for source and recognized configuration after directory exclusions and binary filtering. |
| Raw acquisition | 100 MiB each for the Git pack, working copy, ZIP upload, and ZIP extraction. A request can include up to 64 KiB of multipart framing beyond the ZIP upload cap. |
| Entry count | 5,000 entries per Git tree or ZIP. Local folder uploads filter unsupported paths before bundling. |
| Timing | 60 seconds for Git acquisition or HTTP intake, 5 minutes for analysis. |
| Native analyzer | Two concurrent containers, 1 GiB of memory per container, and 45 seconds per run. |
| Snapshot | 32 MiB per import. Stored excerpts are capped at 480 UTF-16 code units per range and 512 KiB per result. |

The backend listens on loopback by default. Native tools run offline in unprivileged Linux containers with read-only source. JavaScript and TypeScript run in a worker with the backend's host privileges. Saved snapshots can contain source excerpts. [Security and reporting](SECURITY.md)

## Performance and memory

Large monorepos require additional memory across the Node analysis worker, browser renderer, and native analyzer containers.

The directory overview groups large results before drawing the graph. Search and queries continue to use the full analysis when the canvas reaches its limits.

## Limitations

- Large Python and Java projects can exhaust analysis budgets, preserving structural relationships while leaving semantic analysis partial. The coverage panel shows any gaps.
- Go runs offline. Resolution of third-party modules depends on dependencies already present in the workspace.
- C and C++ need a matching `compile_commands.json` for stronger include and call evidence. Without it, fallback settings can leave translation units unverified.
- A heuristic edge is an inferred relationship. Unresolved sites do not become graph edges. Inspect the evidence and coverage before drawing conclusions.
- Analysis time and memory vary with workspace shape, the toolchain, and host load. Large monorepos can take much longer than small examples.

## Troubleshooting

| Message | What to do |
| --- | --- |
| The analysis server cannot be reached. | Retry when the service is reachable. Contact the service operator if the problem persists. |
| The repository could not be opened. | Check that the URL names a public GitHub repository. |
| The repository exceeds the size limit. | Check the reported size and limit. Select a smaller folder or remove large inputs. |
| The analysis server is busy. | Wait a few seconds, then choose **Retry analysis**. |
| The native analyzer is unavailable. | Contact the service operator if the repository requires a native analyzer. |
| Analysis exceeded the time limit. | Retry with a smaller folder or a narrower portion of the repository. |
| The ZIP archive could not be read. | Select the source folder again or create a fresh ZIP with the source files. |
| The server could not complete the request. | Open **Details** and share the request ID with the service operator. |

## License

Cockpit is available under the [MIT license](LICENSE).
