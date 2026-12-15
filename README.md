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

## Verification

**Resolved-only headline.** Cockpit matched 2,964 of 3,396 Madge pairs (87.3%) in the pinned NestJS comparison. A separate 432 heuristic pairs matched through root path aliases. Madge read the same aliases, so those matches do not independently verify the heuristic targets.

| Repository | Reference | Resolved pairs shared | Heuristic pairs shared |
|---|---|---:|---:|
| p-limit | Madge | 1 of 3 | 2 |
| ufo | Madge | 17 of 17 | 0 |
| chi | `go list -deps` | 1 of 1 | 0 |

Madge compares file dependencies between selected source files. The Go comparison deduplicates file relationships into local package pairs. These checks do not measure call-edge accuracy.

The [pinned repository corpus](server/test/corpus.json) checks file and edge counts, coverage, and applicable reference comparisons.

## Tested on real repositories

Measurements used Windows 11 Home Single Language build 26300, an Intel Core i5-13420H with 12 logical processors, 15.63 GiB of RAM, and Docker Desktop's Linux engine for native analysis.

Structural and semantic counts show files processed in each tier. Verified counts also reflect unresolved imports, compiler errors, and other coverage gaps. File and call edge counts are shown as resolved / heuristic. A blank cell means the corresponding value was not recorded. Timings describe different runs and workloads.

| Repository and revision | Languages | Supported files | Coverage | File edges | Call edges | Wall time | Peak memory | Outcome |
| --- | --- | ---: | --- | ---: | ---: | --- | --- | --- |
| p-limit `a8a6fbe` | JavaScript, TypeScript | 5 | Verified JS 2/4, TS 0/1 | 1 / 3 | 34 / 0 | 1.00 s ZIP | 329 MiB Node | The JavaScript graph includes a heuristic path. The TypeScript declaration had unresolved symbols. |
| ufo `f06c800` | TypeScript | 7 eligible | Verified TS 7/7 | 17 / 0 | 96 / 3 | 0.60 s ZIP | 208 MiB Node | All configured TypeScript files verified. Configuration excluded 14 TS files and one JS file. |
| chi `7a71d40` | Go | 91 | Structural 37/91, semantic 36/91, verified 36/91 | 6 / 0 | 127 / 0 | 5.30 s ZIP | 121 MiB Node, 597 MiB native | The comparable package pair matched. Offline loading and compiler errors limited coverage. |
| ItsDangerous `672971d` | Python | 15 | Structural 15/15, semantic 15/15, verified 7/15 | 0 / 37 | 0 / 38 | 9.32 s ZIP | 109 MiB Node, 100 MiB native | Both tiers processed all files. Eight files still had unresolved symbols. |
| JSON-java `66163bf` | Java | 86 | Structural 86/86, semantic 86/86, verified 61/86 | 93 / 142 | 0 / 1,724 | 6.37 s ZIP | 180 MiB Node, 261 MiB native | Both tiers finished. Some imports and types needed more source or classpath context. |
| inih `523093e` | C, C++ | 14 | C structural 9/10, semantic 0/10, verified 0/10. C++ structural 4/4, semantic 1/4, verified 1/4 | 13 / 0 | 22 / 0 | 2.23 s ZIP | 110 MiB Node, 132 MiB native | Fallback settings recovered includes, but missing compile commands limited verification. |
| NestJS `f4ec6fd` | TypeScript, JavaScript | 2,390 | Verified TS 1,036/2,218 eligible | 5,773 / 851 | 11,008 / 923 | 55.51 / 58.51 s GitHub, cold / warm | Node 1,740.6 / 1,773.9 MiB with observer, Chromium renderer 454.5 / 458.5 MiB | The snapshot reopened offline. Unresolved calls and root aliases still limit confidence. |
| SQLAlchemy `c3c8a1f` | Python | 681 | Structural 678/680, semantic 0/680 in Chromium | 0 / 9,843 | 0 / 0 | 77.95 s folder | 502.7 MiB Node, 113.1 MiB native | Structure survived. The semantic budget ran out before any file completed that tier. |
| Prometheus `d1b193e` | Go, TypeScript, JavaScript, Python | 1,056 | Verified Go 15/784 | 1,701 / 0 | 931 / 16 | 50.39 / 47.64 s GitHub, cold / warm | Node 563.7 / 611.4 MiB, native 616.8 / 568.7 MiB, Chromium renderer 258.2 / 282.1 MiB | The overview rendered and comparable offline Go imports matched. Most Go files remained unverified. |
| Guava `c4f943c` | Java, JavaScript | 3,209 | Java structural 3,207/3,207, semantic 31/3,207 | 6,107 / 0 | 0 / 0 | 112.83 s checkout | 153.4 MiB native | The Java structure survived. The deadline ended semantic analysis before any concrete call edge was recorded. |
| curl `b7510ab`, without compile commands | C, C++, Python | 1,174 | Verified C 174/1,116, C++ 0/2, Python 0/56 | 1,818 / 0 | 0 / 0 | 99.11 s folder | | Fallback settings recovered includes and yielded no call edges. |
| curl `b7510ab`, with compile commands | C, C++, Python | 1,175 | Verified C 304/1,117, C++ 0/2, Python 0/56 | 1,275 / 0 | 4,550 / 0 | 99.65 s folder | | One Linux build configuration yielded resolved calls. Other build options were outside this result. |
| es-toolkit `b8fdd54`, library source | TypeScript | 567 | Verified 567/567 | 1,307 / 0 | 515 / 215 | 3.988 s gallery analysis | | The snapshot verified all files under `src`. Tests and tooling were outside its scope. |
| ASTRA-NET `43d7894` | TypeScript, JavaScript | 239 source and configuration inputs | 67 TS files analyzed, 0 JS files analyzed | Split unavailable | Split unavailable | | | GitHub returned HTTP 200 with 223 graph files, 520 file edges, and 1,963 call edges. |
| Caddy `23ef0d1` | Go, JavaScript | 431 | Go structural 211/429, semantic 6/429, verified 6/429. JS verified 2/2 | 434 / 0 | 407 / 0 | 36.681 s gallery analysis | | The graph contained local relationships. Offline dependency gaps kept it out of the gallery. |
| Apache Commons Lang `db55c3e` | Java | 668 | Structural 668/668, semantic 281/668, verified 255/668 | 754 / 282 | 0 / 3,548 | 50.479 s gallery analysis | | Structure completed. Semantic coverage and the single-node opening view fell below the gallery bar. |

The corpus edges and coverage are from the 15 December 2026 verification. Its ZIP timings and memory peaks come from a separate 13 December profile and may be stale. The NestJS, Prometheus, and paired curl browser results are 13 to 14 December captures from before the native checkpoint and scheduling changes. The SQLAlchemy and Guava rows use the 14 December checkpoint captures. The gallery measurements and ASTRA-NET GitHub run are from 15 December.

In separate curl GitHub captures without a compilation database, peak memory was 177.6 / 174.8 MiB for Node, 212.4 / 214.3 MiB for native analysis, and 171.8 / 186.3 MiB for the Chromium renderer, cold / warm. Both captures returned 1,913 resolved include edges and zero call edges.

In a separate 15 December clean-checkout smoke run without Docker, the included TypeScript fixture showed five dependency edges and the p-limit snapshot showed a one-hop heuristic path. The browser check took 3.326 s and the whole smoke run took 22.33 s.

**JavaScript and TypeScript.** ufo and the scoped es-toolkit example verified every eligible TypeScript file. NestJS and ASTRA-NET show how project configuration and larger workspaces can leave gaps, and NestJS root aliases account for heuristic file edges.

**Python.** ItsDangerous completed both tiers while some files still had unresolved symbols. SQLAlchemy shows that the source-level graph can survive when the semantic pass exhausts its budget.

**Go.** The chi and Prometheus package comparisons cover the local relationships visible to both tools. Caddy shows that offline dependencies can leave most source files outside verified coverage even when the graph contains useful edges.

**Java.** JSON-java completed both tiers, with lower verification where classpath context was incomplete. Guava and Commons Lang retained structure under the semantic deadline. Commons Lang still returned heuristic calls in its completed portion.

**C and C++.** Inih retained include evidence under fallback settings. The curl comparison shows how a matching compilation database improves C call evidence, while C++ files in that workspace remained unverified.

## Performance and memory

A separate NestJS profile measured a cold peak of 1,225.8 MiB Node RSS and 194.5 MiB Chromium JavaScript heap after the symbol indexing change. The warm profile measured 1,223.1 MiB Node RSS and 234.6 MiB Chromium JavaScript heap. Allow additional memory for the operating system, the rest of the browser, and native analyzers. Small fixture results are not a sizing guide for a large monorepo.

The directory overview groups large results before drawing the graph. Search and queries continue to use the full analysis when the canvas reaches its limits.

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

Cockpit is available under the [MIT license](LICENSE). Previously distributed snapshots retain their upstream attribution and license terms. [Third-party notices](THIRD_PARTY_NOTICES.md)
