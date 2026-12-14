## Cockpit

### What This Is

Cockpit is a focused, interactive dependency explorer for source code repositories. Its only job is to answer three related questions, with evidence that can actually be inspected: what depends on what, why that dependency exists, and where in the code it's expressed.

Give it a public GitHub repository URL or a local project folder. It outputs an interactive, source-backed graph of file and module dependencies, plus function-to-function calls. A high-level dependency should be traceable all the way down to the exact symbol and source location behind it, without reading an auto-generated codebase summary.

Cockpit is an analysis and navigation tool. It's not an architectural quality grader, a runtime tracer, an IDE, or an AI assistant. What matters most here is correctness, traceability, legibility, and keeping interaction cost low. A smaller graph that's upfront about its limits beats a complete-looking one full of guessed relationships.

This document describes where the product is meant to end up, not a claim that every piece already works. The current repository is the implementation baseline. Where it behaves differently from what's written here, this document wins.

### Scope

#### Supported Languages

The target language set is **JavaScript, TypeScript, Python, Go, Java, C, and C++**. JavaScript and TypeScript share most of their analysis infrastructure; C and C++ share Clang-based infrastructure. Supporting a language is a specific capability with its own coverage and prerequisites, not a blanket promise that every repository in that language gets fully analyzed.

Cockpit can analyze repositories that mix several supported languages. Each language gets indexed by its own resolution rules. Cross-language calls, through FFI, generated bindings, RPC, or reflection, don't get inferred just because names look similar across languages. Those relationships need real, semantically supported evidence. Otherwise they stay out of the resolved call graph.

HTML, CSS, and other unrelated assets aren't analysis targets. Build manifests and language configuration files can be read as resolution metadata without turning into graph features.

#### Required Capabilities

- **File/module dependency view.** Project source files and their statically established imports, includes, or module dependencies, including across folders. Each language's actual dependency unit gets respected instead of inventing edges between arbitrary files.
- **Function dependency view.** Calls between resolvable project-defined functions, methods, and constructors, whether they're in the same file, a different file, or a different directory. The graph expands out from a selected file or function rather than rendering every callable at once.
- **Evidence-backed inspection.** Selecting an edge surfaces the imported or referenced symbol, where it came from, the resolved target definition when there is one, and the exact source location. A reference never gets mislabeled as a call.
- **Focused exploration.** Search for files and functions, select, zoom and pan, highlight incoming and outgoing relationships, and expand the neighborhood incrementally. Selection stays reversible and easy to follow.
- **Circular file-dependency highlighting.** Directed cycles among resolved file-level dependency edges get found, and the components involved get highlighted. This is a visual aid, not a separate scoring system.

#### Explicit Non-Goals

Environment-variable tracing, orphan or dead-code detection, entry-point heuristics, fan-in/fan-out dashboards, architectural health scores, AI-generated explanations, automatic refactoring, runtime execution tracing, dependency vulnerability scanning, framework-specific application modeling, and multiple competing graph renderers are all out of scope.

Basic incoming/outgoing dependency counts can show up as incidental metadata in the inspector. They don't grow into a metrics dashboard. An external dependency can be named in the inspector when it explains an import, but rendering the full third-party dependency ecosystem isn't part of the default graph.

### Architectural Principles

#### Evidence Before Visualization

The graph is a derived view of static source evidence. Whatever analyzer produces it has to preserve the source location and resolution outcome of every import, reference, and call that matters. The visualization layer never resolves symbols on its own, never guesses an edge from a name, and never quietly turns a possible target into a confirmed one.

#### Keeping Syntax and Semantics Separate

An AST parser tells you what syntactic construct exists and what scope it sits in. A semantic analyzer or compiler index tells you which declaration a symbol actually refers to. Neither one by itself is a general-purpose call graph. Cockpit joins both kinds of evidence and validates the relationship before it ever becomes a call edge.

#### One Graph, Interpreted Per Language

Language adapters emit a normalized intermediate representation. The core graph builder and the React client don't contain any Python-, Go-, Java-, or C++-specific resolution logic. That logic lives in the adapters. The normalized model still has to carry enough language-specific context to avoid false equivalences; for example, a Go package import isn't an import of every `.go` file in that package.

#### Minimal Changes, Earned Replacements

Reusing what already works beats adding a replacement for its own sake. The npm workspace architecture, the Express ingestion routes, the `ts-morph` integration, and the Cytoscape renderer are all worth keeping. A new indexer earns its place only if it genuinely improves semantic coverage or lowers maintenance cost. Two analyzers don't run on the same language with their outputs merged indiscriminately; each output needs a clear authority and a deduplication rule.

### System Architecture

The architecture diagram is maintained separately and dropped in here. Whatever gets built has to follow this data flow:

**GitHub URL or local folder → validated, bounded workspace → source discovery and configuration detection → language adapters → semantic references and AST call sites → normalized dependency evidence → file and function graphs → interactive Cytoscape views and source inspector.**

There are three existing npm workspaces, each with a stable job. **`@cockpit/core`** owns analysis and the graph contracts. **`@cockpit/server`** owns ingestion, process orchestration, limits, and HTTP delivery. **`client`** owns graph presentation and interaction. These are logical boundaries, not an invitation to spin up more packages or services.

#### Core Analysis Boundary

The core takes in a validated workspace and analysis options, and returns a deterministic, serializable analysis result containing normalized nodes, edges, source evidence, language-level coverage information, and diagnostics. It knows nothing about HTTP, GitHub URL handling, browser state, UI layout, or uploads.

#### Server Boundary

The server acquires a workspace, calls the core analysis pipeline, and returns its result. It can start without Docker. Discovery selects the tools, and native requests check the trusted local image before launching the selected analyzers. The server owns temporary workspace cleanup, request cancellation, and limits for the analyzer subprocess.

#### Client Boundary

The client receives the completed graph and evidence. It derives visible subgraphs from selection and focus state instead of requesting a new static analysis on every click. It never treats its own rendering output as the source of truth. Graph state, selection state, and source evidence stay logically separate.

The default overview groups the full filtered file graph by repository directories. Directory chains with no files or sibling directories share a label. Expanded folders are Cytoscape compounds laid out by the ELK worker. A link between visible groups carries the count and evidence of its underlying dependencies. Links within a collapsed group appear when the relevant folders are opened. The overview checks the visible node and edge caps after aggregation and offers a narrower scope when an expansion would exceed them.

#### Path finder

Path finder searches the full file or call index for the active view. Each hop follows a dependency or call in its original direction. It starts with a breadth-first search and finds alternatives by keeping a prefix and trying another next hop. Distinct paths have different ordered node sequences. Parallel edges between the same nodes and repeat visits in a cycle do not create alternatives. The finder shows up to three paths in ascending hop count. Evidence comes from the original edge, including its kind and resolution.

Heuristic edges are included by default and can be excluded. Unresolved edges are never traversed. When a search fails, the panel counts unresolved import and include sites in the endpoint files, or unresolved calls attributed to the endpoint functions. The chosen path opens its folders in the overview. If it exceeds the canvas limits, all hops remain available in the inspector list.

#### Impact

Impact searches the active graph's full incoming index to find dependents or callers. Depth measures the fewest hops back to the changed node. It starts at one hop and supports two, three, or all reachable hops. Each node counts once and the changed node is excluded from the total, including when a cycle returns to it. It follows resolved and heuristic edges. Its canvas shows the changed node and relationships between the affected nodes within scope. When the canvas limits are exceeded, the directory list still contains every result.

#### Start here

The orientation panel uses the full file index before display filters. It lists up to ten files, ordered by distinct incoming files and then path. Package nodes and self-links are excluded from these counts. It reports the number of cycle groups and the size of the largest group. Selecting a file opens its ancestor folders. Selecting the largest cycle filters the overview to that group and expands its folders when it fits. Selecting a hidden test file or a cycle containing one reveals test files.

Entry points require explicit source or package evidence. The panel shows each file once. Native languages with unavailable analysis or an image that lacks entry-point reporting are named in the panel.

| Language | Entry-point rule |
|---|---|
| JavaScript and TypeScript | A `package.json` `main` or `bin` target names an exact analyzed source file inside that package. Both the string and map forms of `bin` are supported. Invalid manifests, generated targets, and indirect resolution are omitted. |
| Go | A non-test file in a type-checked `package main` declares a top-level `func main()` with a body and no parameters or results. |
| Python | A module-level `if` compares `__name__` directly to the literal `"__main__"` with `==`, in either operand order. |
| Java | A unique project type declares `public static void main` with a body and a single `java.lang.String[]` or `java.lang.String...` parameter. |
| C and C++ | Clang recognizes a definition of the program `main` in a translation unit without compiler errors under the active settings. |

### Input Acquisition and Workspace Handling

#### Public GitHub Repository

GitHub input accepts validated public HTTPS repository URLs. The server launches Git with argument arrays and an isolated configuration. It monitors shallow-clone pack size and checks the tree's file count and expanded size before checkout. A deadline or client disconnect terminates the Git process tree before workspace cleanup. Redirects, credential prompts, submodule fetching, and Git LFS filters are disabled during acquisition. Symlink entries are omitted from analysis.

The analysis result records the repository URL and the resolved commit SHA, so source locations link to the exact revision that got analyzed, not a branch that keeps moving. Repository contents are treated as untrusted data. Cloning a repo is not permission to run its scripts.

#### Local Folder

The browser can use a directory picker or directory-upload capability to enumerate a user-selected folder. `JSZip` packages the selected files; `Multer` receives the upload. Browser APIs and permissions aren't consistent across browsers, so local selection has to degrade gracefully rather than assuming every browser exposes the same File System Access API.

Relative paths get preserved, irrelevant generated or dependency directories get excluded, and secrets that don't need to be there don't get uploaded. The client has to report any exclusion that materially changes the analysis. A local-folder upload is a snapshot, not a live filesystem mount or a continuous watcher.

The server uses **`yauzl`** to stream ZIP entries into a temporary workspace. It enforces compressed and expanded byte limits, an entry-count limit, and a path-depth limit. It validates paths, entry types, decompressed sizes and checksums before passing the workspace to analysis.

#### Workspace Lifetime

Every analysis gets its own isolated temporary workspace. Source copies, native analyzer output, and parser artifacts are all scoped to that one analysis and get removed on completion, cancellation, timeout, or failure. The response retains deduplicated source excerpts of up to 480 characters plus a truncation marker, within a 512 KiB budget. Exact source locations remain available when the excerpt budget is reached.

Canceling a browser analysis aborts its HTTP request. The server terminates the JS/TS worker or stops the active Git or Docker subprocess before cleaning up. The browser keeps the last successful graph while work runs and uses a request identifier to ignore late results. Retry reruns the same input.

### Source Discovery and Configuration

Scan supported source extensions and exclude the usual suspects: generated content, version-control metadata, vendored dependency trees, caches, and binary files. Respect recognized source roots and project configuration where it exists. Don't follow symlinks outside the workspace. Keep a warning around whenever exclusion or missing generated sources make resolution incomplete.

Discovery is language-aware. Relevant configuration includes `tsconfig.json`/`jsconfig.json` and `package.json` for JS/TS, Python project/environment configuration, `go.mod`/`go.work` for Go, Maven/Gradle metadata for Java, and compilation databases such as `compile_commands.json` for C/C++. Configuration files are analysis inputs; their presence doesn't create an unrelated dashboard feature.

A file belongs to the graph by its normalized repository-relative path. Absolute temporary workspace paths never appear in graph IDs or API responses.

### Static Analysis Technologies

#### Direct Analysis and Result Protocol

JavaScript and TypeScript use the existing `ts-morph` and TypeScript compiler path. Python uses `ast` for source syntax and Jedi for project-aware resolution. Go uses `go/packages`, `go/parser`, `go/ast`, and `go/types`. Java uses JavaParser and JavaSymbolSolver with an index of parsed package-qualified declarations, JDK types and optional trusted classpath JARs. C and C++ use Clang LibTooling with preprocessor callbacks and semantic AST visitors.

The native tools return one bounded JSON object on stdout. Protocol version 1 names the pinned tool and provides tables for parsed files, package identities, callable declarations, dependency sites, call sites, and diagnostics. Locations identify repository-relative files with zero-based lines and exclusive ends. Java uses UTF-16 columns. The other tools return Unicode code-point columns. Core validates paths, file content hashes, source ranges, declaration identities, output size and row counts, then converts ranges to UTF-16 and aggregates evidence into the existing graph.

Go uses compiler-loaded package identity for imports and file locations for calls. Python and Java use resolved project declarations. Clang uses compiler declaration identities to link definitions across translation units, and compiler language mode to classify headers. Conflicting compiler targets for a call site are reported as ambiguous. Dynamic or virtual dispatch stays unresolved when the analyzer cannot establish the executed target.

### The Normalized Model

#### Graph Semantics

Cockpit keeps two user-facing graph projections built from one normalized evidence model:

- A **file/module graph**, where a directed edge `A → B` means A has a statically established dependency on B. For Go and other languages with package imports, the target might be a package node rather than an invented file target. C/C++ headers are valid file targets for include edges.
- A **function-call graph**, where a directed edge `caller → callee` means a qualifying call expression inside `caller` has been semantically tied to `callee`. Same-file calls and cross-file calls use the same representation. These edges represent static analysis, not observed runtime execution.

An import or symbol reference can support the file inspector without implying a function-call edge. A function call doesn't need a textual `import` in the caller's file either; same-file calls, class relationships, and resolvable globals are all examples.

#### Canonical Entities and Evidence

The wire format is meant to be small, typed, versioned, and extensible, without embedding parser-specific AST objects. The TypeScript interfaces below are illustrative contracts. Fields might shift once they get validated against real analyzer output, but their meaning is fixed.

```ts
type Language =
  | 'javascript' | 'typescript' | 'python'
  | 'go' | 'java' | 'c' | 'cpp';

type Resolution = 'resolved' | 'ambiguous' | 'unresolved';
type DependencyKind = 'import' | 'include' | 'call';

type SourceRange = {
  file: string; // normalized repository-relative path
  startLine: number; // zero-based, inclusive
  startColumn: number;
  endLine: number; // zero-based, exclusive position
  endColumn: number;
};

type DependencyNode = {
  id: string;
  kind: 'file' | 'package' | 'function';
  language: Language;
  name: string;
  file?: string; // mandatory for a file or source-defined function
  range?: SourceRange; // declaration span when known
  semanticKey?: string; // compiler identity when available
};

type DependencyEvidence = {
  kind: DependencyKind | 'symbol-reference';
  at: SourceRange; // exact import, include, reference, or call site
  sourceSymbol?: string; // enclosing caller or scope identity
  targetSymbol?: string; // resolved definition identity, if known
  importedName?: string; // imported spelling, where applicable
  resolvedName?: string; // canonical target spelling, if known
  typeOnly?: boolean;
  excerpt?: string; // bounded source excerpt for inspection
};

type DependencyEdge = {
  id: string;
  source: string; // consumer/caller node ID
  target: string; // supplier/callee node ID
  kind: DependencyKind;
  evidence: DependencyEvidence[];
};

type UnresolvedSite = {
  kind: DependencyKind | 'symbol-reference';
  at: SourceRange;
  reason: string;
  candidates?: string[]; // never presented as confirmed targets
};

type LanguageCoverage = {
  language: Language;
  status: 'complete' | 'partial' | 'unavailable';
  analyzer: string;
  diagnostics: string[];
};

type CockpitGraph = {
  schemaVersion: string;
  source: { kind: 'github' | 'upload'; commit?: string; url?: string };
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  unresolved: UnresolvedSite[];
  coverage: LanguageCoverage[];
};
```

"Complete" means the configured analysis ran without known coverage gaps for its declared scope. It does not mean static analysis found every possible runtime call. The absence of an edge is never proof that no runtime dependency exists.

#### Identity and Location Rules

File IDs come from normalized repository-relative paths. Callable IDs distinguish overloads, methods, and same-name declarations using a stable semantic key and, when needed, the declaration location. A human-readable function name by itself isn't an identifier. IDs have to be deterministic for a given source snapshot and analyzer configuration.

All ranges use one documented internal indexing convention. Language analyzers and editor APIs don't all agree on character offset or byte conventions, so adapters have to normalize these correctly, Unicode and CRLF included. Users see one-based line numbers, while exact source paths stay separate from the shortened labels users actually see.

#### Unresolved and Ambiguous Relationships

Accepted file targets and callable targets produce graph edges. Ambiguous or unresolved call sites go into `unresolved`. An analyzer can identify the declaration of a virtual or interface method while leaving the invoked implementation unknown.

A function-call edge never gets inferred from matching names, an import list, a type annotation, a method reference, a function passed as a callback, or textual substring matching. A constructor invocation can count as a call if its target resolves. Dynamic imports and indirect dispatch only get recorded to the extent the analyzers can support a defensible target.

#### Deduplication and Provenance

Multiple occurrences between the same caller and callee can collapse into one visible edge, but every call site stays in that edge's evidence collection. Indexer identity and diagnostics stay around internally for troubleshooting. Duplicate source occurrences get merged using normalized file, range, symbol, and relationship kind, never display names.

Each edge carries `kind` (`import`, `include`, `package`, or `call`), `resolution`, and UTF-16 `evidence` ranges. `invocation` preserves the distinction between an ordinary call and construction. Java file links supported by references use the `import` family with a `reference` evidence category. Existing secondary evidence categories and selected overload ranges remain inspectable. An edge is `resolved` if at least one site independently establishes its target. An edge supported only by inference is `heuristic` and appears dotted. A cycle still uses the same dependency edges as before.

| Analyzer | Resolved | Heuristic |
|---|---|---|
| JS and TS | The TypeScript compiler independently agrees with the existing import target. For calls, the compiler-selected signature agrees with the implementation found by binding and write checks. | The workspace path resolver supplies an import the compiler cannot confirm. Calls with signature or binding uncertainty are heuristic, including cross-file calls when the compiler host used a workspace resolution fallback. |
| Python | | Jedi-inferred project imports and callable targets. The adapter validates their source locations, but Python can change imports or bindings at runtime. |
| Go | `go/packages` identifies the workspace package. `go/types` identifies a direct function or concrete method declaration. | |
| Java | Explicit imports bind to a package-qualified project type or to the owner type of a static import. | JavaSymbolSolver type and member references, plus its selected call targets and overloads. The adapter checks for duplicates and virtual dispatch, but the workspace solver can have less context than the real build. |
| C and C++ | Clang preprocessor callbacks identify the included file. Clang ASTs bind direct calls and overloads to a unique definition under the active compilation settings. | |

Clang evidence is conditional on the active settings, including compiler defaults when no matching compilation database exists. Coverage flags that configuration gap. `unresolved` covers unknown imports and unknown or ambiguous calls. These remain in `dependencyIssues` and `functionGraph.unresolved` with their source ranges and do not contribute graph edges or counts. Module initialization calls remain source evidence without a synthetic caller.

If the selected TypeScript project cannot resolve an import, an explicit root `paths` alias may provide a heuristic file edge to an included source file. A matching local alias or a compiler binding to another file takes precedence. An explicitly supplied config stays self-contained. This fallback does not change the compiler's call resolution or source selection.

The core produces consistently ordered nodes, edges, evidence, and diagnostics for identical inputs. That gives reproducible tests, stable UI selection, and room to change the contract later without needing a database.

### Building the Dependencies

#### File and Module Edges

Dependency declarations get identified using syntax plus language-aware resolution. Local project targets resolve through the right compiler or analyzer. The import statement's location, the imported spelling, aliased targets, type-only status, and the source module all get preserved. Repeated declarations between the same file/module endpoints get aggregated, but all the evidence stays.

Third-party package imports can be recorded as explanatory external names without becoming graph nodes by default. Re-exports and aliases resolve through actual symbol bindings, not naive filename or identifier matching. Configuration-dependent edges get qualified when the active build context excludes some possible imports.

#### Function and Method Call Edges

For each potential call expression, the enclosing callable gets identified, local or nested functions included, the callee is bound to a declaration using the native analyzer or compiler, the dispatch classified, and a call edge only emitted when the relationship actually holds up.

The caller can live in any directory. Nested functions get their own identities; a call inside a nested function doesn't automatically belong to the outer function. Calls from module-level initialization can stay in the inspection evidence without a fictional function node invented for them. Imported symbols used as values show up as references, not calls.

Different language adapters give different precision: a direct Go function call, a statically resolved Java overload, a Python dynamic attribute call, and a C++ virtual call don't carry the same certainty. Coverage and unresolved diagnostics need to reflect that instead of forcing one universal success label on everything.

#### Circular Dependencies

Tarjan's algorithm groups strongly connected components in the directed file/module graph. Components with more than one member, and single members with self-dependency edges, are returned in `analysis.cycles`. The file view highlights each component's members and all its internal edges.

Where package nodes are involved, cycles get labeled at the right abstraction level. A package-level cycle never turns into a claim about specific source files without evidence for it.

### Backend and HTTP

#### Running the Analysis

Node.js and Express stay as a thin orchestration server. The native provider uses **`child_process.spawn`** with argument arrays and `shell: false` to run an operator-configured local Docker image pinned by digest or ID. It bounds stdout, stderr, runtime, and concurrent containers and removes the container when analysis is canceled. Native source parsing runs in the container, and core normalizes the response.

Both backend commands can listen without Docker. For native development, `npm -w @cockpit/server run prepare:native` builds or reuses a local image by fingerprint. Set `COCKPIT_ANALYZER_IMAGE` to the printed image ID. Production native analysis uses a trusted local image provisioned and pinned by the operator.

The optional native health probe checks the Linux Docker engine and runs a bounded smoke test with read-only, offline fixtures. Core validates the smoke results with the same protocol reader used for project analysis. Native analysis instead uses a cached Docker and image check, then invokes the tool selected by discovery. Both checks reuse a success for 60 seconds or a failure for five seconds. Analysis reports runtime failures through the affected languages' diagnostics and `failureCode`.

#### API Shape

The existing ingestion entry points stay, with their execution semantics made consistent:

- `POST /api/analyze` takes a GitHub repository URL.
- `POST /api/analyze-upload` takes the user-selected project ZIP.
- `GET /api/health` reports HTTP liveness. `GET /api/health/native` reports native runtime readiness and returns `503` with a diagnostic code when unavailable.
- Each route returns the graph in its original HTTP response, with optional `languageCoverage` entries containing a language, repository-relative root, analyzer, status, and diagnostics.
- File edges can include a dependency kind and source ranges. Go package nodes carry a stable ID, package path, and language. The function graph retains its existing nodes, grouped call sites, unresolved calls, and coverage fields.

#### Resource Limits and Failures

Uploads have compressed size, expanded size, and file-count caps. The native provider limits snapshot bytes, file count, time, memory, CPU, processes, and output. Missing prerequisites and invalid or failed analyzer results produce scoped diagnostics so successfully analyzed languages remain available.

### Security and Trust

Everything coming from GitHub or an upload is untrusted. Parsing the source is fine; running arbitrary repository code, package lifecycle scripts, Makefiles, Maven/Gradle builds, shell scripts, dependency installers, or compiler plugins is not automatically allowed. Some semantic indexers internally invoke build tools or dependency discovery on their own, so the server needs to know and enforce each adapter's execution prerequisites before calling it.

A publicly reachable shared server can't enable build-capable indexing of untrusted projects without isolation strong enough to survive arbitrary code execution: a hardened sandbox or container with disabled or tightly controlled networking, CPU/memory/process limits, a temporary filesystem, and no host credentials. A temporary directory by itself is not a security sandbox. Without that isolation, build-dependent languages get partial coverage instead of a weaker trust boundary.

The host copies regular files into a private read-only mount, excluding Git metadata and symlinks. It hashes source bytes before analysis and checks the workspace again afterward. Core only accepts evidence at paths with matching host hashes. Containers run offline as an unprivileged user with resource limits. Java uses trusted classpath artifacts. Go disables package drivers, CGO, and downloads. Clang accepts a restricted set of compilation database options and omits plugins, response files and external include paths.

Native languages discovered in the same workspace can run together. A single global queue bounds snapshot preparation and analyzer execution at two operations across requests. Canceled work leaves the queue or waits for its owned container and snapshot to be removed. The result order follows discovery. The analyzer memory, CPU, process, and wall-clock limits still apply to each active container.

Python extracts imports from the AST and resolves paths against the discovered modules and declared roots. Java uses the installed JDK parser with annotation processing disabled to index qualified declarations and imports, then uses JavaParser for semantic inspection. Both emit an initial structural record and complete per-file semantic checkpoints. The host accepts a capped prefix through the last complete record on an interruption and checks the same source hashes and locations as a complete analysis. Timeouts come from the host or bounded analyzer passes. Docker's OOM event provides evidence for labeling an external kill as memory exhaustion. A canceled request discards its output.

Java wildcard imports use local identifier matches and carry heuristic provenance. A candidate in the importing module can resolve a duplicate qualified name when the module contains exactly one match. Python imports still carry heuristic provenance, including explicit re-export chains. Both adapters retain completed calls under their existing heuristic provenance. Go and Clang expose the same coverage fields using accepted file rows and verified units. Go also counts concrete targets among inspected call sites. Clang's unit counts cannot express all headers parsed through an include or changes in preprocessor context.

ZIP traversal, archive bombs, symlink escape, Git URL option injection, unexpected credential use, and unbounded process spawning all get guarded against. All API input gets validated. Error messages and stored source excerpts get sanitized so they don't leak server paths, environment variables, credentials, or unrelated local data. Uploaded code is ephemeral and never used for model training or external indexing services; analyses stay local to the deployed server unless that policy is deliberately changed.

### Client and Visualization

#### Renderer and Layout

React 19, TypeScript, and Vite make up the client, with **Cytoscape.js** as the sole renderer. **`elkjs`** arranges the visible graph in a browser worker, using layered positioning and routed edges. The client owns the worker lifecycle so it can cancel obsolete layouts and fall back to a grid when layout fails.

The client only lays out the visible subgraph, not thousands of hidden nodes. Search and focus run on adjacency indexes built from the normalized graph. Graph rendering is a projection of immutable analysis data; switching a selection never mutates the underlying dependency evidence.

#### User Interaction

The default view is the file/module graph. Selecting a file highlights its direct dependencies and dependents and opens a compact inspector. Selecting an edge shows the exact import/include statements, the referenced symbols, source lines, and any call evidence. A deliberate switch or expansion action opens the function-call view, scoped to the selected file or function and its neighborhood.

In the function view, node labels show qualified function/method names with short file context. An edge's inspector lists every supporting call site and the resolved target declaration. Clicking can jump to the next caller or callee. You can get back to the file view without losing your place. Search covers files and functions, and clearing the selection gets you back to an uncluttered canvas.

**`shiki`** handles syntax-highlighted, read-only source excerpts if the inspector can't present code clearly on its own. That's a presentation dependency, not a code-analysis component. Source evidence stays accessible even if highlighting fails for some reason.

#### Information Density

The layout calls for an expansive central canvas with a contextual, collapsible inspector. Ingestion stays visible but compact. No permanent metrics panels, multiple filter categories, architectural badges, or redundant graph engines cluttering things up.

Dependency direction gets explained consistently in the interface: **consumer/caller → supplier/callee**. A large repository should open into a readable, bounded view that can be selectively expanded. A graph that renders every single function isn't automatically useful just because it's technically possible to render it.

### Performance

Parse and semantically index the repository once per analysis job. Build adjacency indexes for incoming and outgoing neighbors, and cache file-to-function and function-to-file associations inside the returned graph or client-derived indexes. Source analysis doesn't get recomputed every time someone clicks around, filters, or opens the inspector.

Source snapshots stay bounded, and the expensive native analyzers run outside the HTTP event loop under concurrency limits. Expensive layout operations can move off the main browser thread if profiling shows interaction stalls. Visible-subgraph extraction, incremental expansion, and evidence aggregation come before reaching for virtualized rendering or a different graph library.

This is built for modest-to-medium repositories, at least for now. Resource limits and explicit partial results beat silently accepting arbitrarily large repositories and dropping relationships without saying so. A graph database or a distributed compute layer isn't on the table unless the repository limits actually in place require one.

### Correctness and Testing

#### Semantic Accuracy

The graph gets validated against hand-verified fixture repositories for each language: same-file calls, cross-folder calls, re-exports, aliases, overloaded methods, nested functions, constructors, type-only references, packages/modules, missing dependencies, and unresolved dynamic calls. Precision (every reported edge is valid) matters more than recall (how many relevant static edges got found), and whatever coverage is missing gets disclosed.

A visual edge has to trace back to at least one source location and a defensible resolution rule. Every displayed file or function node has to link back to a real source entity or an explicitly named package abstraction. The graph should never invent a source file to stand in for a Go package, or mislabel a C header include as a function call.

#### Contract and Integration Testing

The repository's existing **`tsx`-based core tests** and **Node.js server tests** stay, along with **Playwright** for browser interactions and graph-selection flows. Deterministic golden outputs for the normalized graph, adapter compatibility tests against pinned native-tool fixtures, API tests for cancellation and partial results, and security tests for path traversal, archive expansion limits, missing configs, and subprocess failures are all getting added. No new testing framework needed just for the sake of uniformity.

Source ranges get tested with Unicode identifiers, CRLF, comments, aliased imports, and multiple occurrences on one line. Edge aggregation has to preserve every call-site location. Running the same pinned repository and configuration twice should produce stable identities and output ordering.

#### Meaningful Diagnostics

The reason behind every unresolved relationship or partial analysis needs to be visible: missing build metadata, unsupported syntax, missing dependencies, dynamic dispatch, compiler errors, excluded files, or an analyzer failure. These diagnostics describe analysis coverage, not architectural quality. They belong in the inspector or a small status area, not a separate reporting feature.

### Technology Decisions

#### Keeping

- **TypeScript**, **Node.js**, **npm workspaces** for the current monorepo and shared graph contracts.
- **Express** and the **Git CLI** for the existing HTTP and GitHub ingestion flow.
- **React 19**, **Vite**, **Cytoscape.js**, and **JSZip** for the existing web experience.
- **`ts-morph`** and the TypeScript compiler for the current JS/TS analysis path.
- **Multer**, with bounded disk-backed uploads instead of unbounded in-memory archive buffering.
- The existing **`tsx`** test tooling, Node server tests, and **Playwright** browser tests.

#### Adding Where It's Actually Needed

- **`elkjs`** for dependency-oriented graph layout.
- **`yauzl`** for bounded ZIP extraction.
- **`zod`** for runtime input/contract validation.
- **`shiki`** for read-only syntax-highlighted evidence snippets.
- Node's built-in **`child_process`**, **`worker_threads`**, filesystem, timers, and cancellation primitives for safe orchestration. These aren't extra npm dependencies.

#### Removing or Avoiding

- Environment-variable tracing, orphan/entry-point heuristics, architectural metrics panels, and exhaustive elementary-cycle enumeration.
- Databases, graph databases, Redis, queues, microservices, LLM services, telemetry platforms, and framework-specific plugins, unless something in the locked product contract actually demands one.

### Existing Repository Baseline and Compatibility

The repository retains JS/TS module resolution, AST-based symbol usage reporting, cycle detection, GitHub and ZIP ingestion, and two Cytoscape views with a shared React inspector. The pipeline extends discovery across supported source types and runs direct native tools for the languages present. The ingestion routes keep their existing response fields. Mixed-language responses can include per-language workspace coverage, Go package nodes, and source evidence on file edges. `functionGraph` holds callable nodes, caller-to-callee edges, module-level calls, unresolved sites, and coverage diagnostics. Ranges use repository-relative paths and zero-based UTF-16 line and column offsets with exclusive ends. The inspector displays one-based coordinates and preserves the exclusive endpoint.

Existing code gets treated as something to reuse, not a reason to keep removed features alive in the public API. Whatever directly helps dependency correctness stays; data contracts that encode concepts the project has moved past get simplified or replaced. None of this is a wholesale rewrite; any replacement needs a real semantic or usability reason behind it.

### Acceptance Invariants

Cockpit satisfies its architectural contract only when the following statements hold:

- Every normal graph edge traces back to a real analyzed source occurrence, attributable to a specific analyzer and language context.
- Function-call edges represent actual calls, not just imports or identifier references; same-file and cross-folder calls get handled the same way.
- Directed edges go consumer/caller → supplier/callee, and the visual treatment never flips that meaning.
- Repository-relative paths, source ranges, overloaded declarations, and symbol identities stay unambiguous.
- Missing configuration, dynamic dispatch, unsupported constructs, and analyzer failures never turn into invented confirmed edges.
- The server treats repository contents as untrusted, bounds its resource use, doesn't silently run project builds, and cleans up its temporary workspaces.
- A selected dependency's precise cause can be inspected, its neighborhood followed, and the surrounding graph returned to without the UI getting in the way.
- This stays a dependency explorer. Adding a language doesn't open the door to unrelated features.

### References

- [Cockpit repository](https://github.com/nikhilvirdi/cockpit)
- [TypeScript compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) and [ts-morph](https://ts-morph.com/)
- [Cytoscape.js](https://js.cytoscape.org/), [Cytoscape ELK adapter](https://github.com/cytoscape/cytoscape.js-elk), and [ELK](https://eclipse.dev/elk/)
- [Node.js child-process API](https://nodejs.org/api/child_process.html), [yauzl](https://www.npmjs.com/package/yauzl), [Zod](https://zod.dev/), and [Shiki](https://shiki.style/)
