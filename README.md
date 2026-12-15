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

Cockpit turns source code into interactive dependency and call graphs. Point it at a public GitHub repository or a local folder to see what depends on what, why the relationship exists, and where to find the evidence in the source. When evidence is available, a connection points to the source location, such as an import, include, or call site.

The static demo offers pre-analyzed example repositories and snapshot import, and analyzing a new repository is unavailable there.

Cockpit works across JavaScript, TypeScript, Python, Go, Java, C, and C++ in the same project. It starts with a directory-level map so large repositories stay readable, then lets you trace a path between two files, see which files or functions a change could affect, and save an analysis as a snapshot you can reopen without a server.

Cockpit marks relationships the analyzers can establish as resolved and draws inferred relationships differently as heuristic. When analysis is incomplete, coverage shows how many files were verified and why others were skipped.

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
| Supported source | 50 MiB for source and recognized configuration after directory exclusions and binary filtering. |
| Raw acquisition | 100 MiB each for the Git pack, working copy, ZIP upload, and ZIP extraction. A request can include up to 64 KiB of multipart framing beyond the ZIP upload cap. |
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

The [pinned repository corpus](server/test/corpus.json) checks file and edge counts, coverage, and applicable reference comparisons.

## Performance and memory

In Windows measurements, the pinned NestJS workspace took about 48 to 50 seconds for the analysis pipeline before browser layout. A separate profile put peak Node memory near 1.2 GiB and warm Chromium JavaScript heap near 235 MiB. Allow additional memory for the operating system, the browser process, and any running native analyzers. The default native configuration permits two concurrent containers at 1 GiB each. Small fixture results are not a sizing guide for a large monorepo.

Start with **Overview** on large results. It groups directories before drawing the graph, and search and queries continue to use the full analysis when the canvas reaches its limits.

## Limitations

- Large Python and Java projects can exhaust analysis budgets. The SQLAlchemy and Guava measurements recovered structure while leaving much of semantic analysis unfinished. The coverage panel shows the gaps.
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

Cockpit is available under the [MIT license](LICENSE). Gallery snapshots retain their upstream attribution and license terms. [Third-party notices](THIRD_PARTY_NOTICES.md)
