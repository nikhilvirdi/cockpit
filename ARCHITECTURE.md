# Cockpit architecture

Cockpit maps file and package dependencies and function calls to source evidence. The server validates GitHub repositories and local uploads, then passes an isolated workspace to the analysis core. The core discovers sources and normalizes analyzer results. The browser renders file and function graphs and keeps the evidence available in the inspector.

## System architecture

### Core analysis boundary

The core takes in a validated workspace and analysis options, and returns a deterministic, serializable analysis result containing normalized nodes, edges, source evidence, language-level coverage information, and diagnostics. It knows nothing about HTTP, GitHub URL handling, browser state, UI layout, or uploads.

### Server boundary

The server acquires a workspace, calls the core analysis pipeline, and returns its result. It can start without Docker. Discovery selects the tools, and native requests check the trusted local image before launching the selected analyzers. The server owns temporary workspace cleanup, request cancellation, and limits for the analyzer subprocess.

### Client boundary

The client receives the completed graph and evidence. It derives visible subgraphs from selection and focus state instead of requesting a new static analysis on every click. It never treats its own rendering output as the source of truth. Graph state, selection state, and source evidence stay logically separate.

The default overview groups the full filtered file graph by repository directories. Directory chains with no files or sibling directories share a label. Expanded folders are Cytoscape compounds laid out by the ELK worker. A link between visible groups carries the count and evidence of its underlying dependencies. Links within a collapsed group appear when the relevant folders are opened. The overview checks the visible node and edge caps after aggregation and offers a narrower scope when an expansion would exceed them.

### Path finder

Path finder searches the full file or call index for the active view. Each hop follows a dependency or call in its original direction. It starts with a breadth-first search and finds alternatives by keeping a prefix and trying another next hop. Distinct paths have different ordered node sequences. Parallel edges between the same nodes and repeat visits in a cycle do not create alternatives. The finder shows up to three paths in ascending hop count. Evidence comes from the original edge, including its kind and resolution.

Heuristic edges are included by default and can be excluded. Unresolved edges are never traversed. When a search fails, the panel counts unresolved import and include sites in the endpoint files, or unresolved calls attributed to the endpoint functions. The chosen path opens its folders in the overview. If it exceeds the canvas limits, all hops remain available in the inspector list.

### Impact

Impact searches the active graph's full incoming index to find dependents or callers. Depth measures the fewest hops back to the changed node. It starts at one hop and supports two, three, or all reachable hops. Each node counts once and the changed node is excluded from the total, including when a cycle returns to it. It follows resolved and heuristic edges. Its canvas shows the changed node and relationships between the affected nodes within scope. When the canvas limits are exceeded, the directory list still contains every result.

### Start here

The orientation panel uses the full file index before display filters. It lists up to ten files, ordered by distinct incoming files and then path. Package nodes and self-links are excluded from these counts. It reports the number of cycle groups and the size of the largest group. Selecting a file opens its ancestor folders. Selecting the largest cycle filters the overview to that group and expands its folders when it fits. Selecting a hidden test file or a cycle containing one reveals test files.

Entry points require explicit source or package evidence. The panel shows each file once. Native languages with unavailable analysis or an image that lacks entry-point reporting are named in the panel.

| Language | Entry-point rule |
|---|---|
| JavaScript and TypeScript | A `package.json` `main` or `bin` target names an exact analyzed source file inside that package. Both the string and map forms of `bin` are supported. Invalid manifests, generated targets, and indirect resolution are omitted. |
| Go | A non-test file in a type-checked `package main` declares a top-level `func main()` with a body and no parameters or results. |
| Python | A module-level `if` compares `__name__` directly to the literal `"__main__"` with `==`, in either operand order. |
| Java | A unique project type declares `public static void main` with a body and a single `java.lang.String[]` or `java.lang.String...` parameter. |
| C and C++ | Clang recognizes a definition of the program `main` in a translation unit without compiler errors under the active settings. |

## Input acquisition and workspace handling

### Public GitHub repository

GitHub input accepts validated public HTTPS repository URLs. The server launches Git with argument arrays and an isolated configuration. It monitors shallow-clone pack size and checks the tree's file count and expanded size before checkout. A deadline or client disconnect terminates the Git process tree before workspace cleanup. Redirects, credential prompts, submodule fetching, and Git LFS filters are disabled during acquisition. Symlink entries are omitted from analysis.

The analysis result records the repository URL and the resolved commit SHA, so source locations link to the exact revision that got analyzed, not a branch that keeps moving. Repository contents are treated as untrusted data. Cloning a repo is not permission to run its scripts.

### Local folder

The browser can use a directory picker or directory-upload capability to enumerate a user-selected folder. `JSZip` packages the selected files; `Multer` receives the upload. Browser APIs and permissions aren't consistent across browsers, so local selection has to degrade gracefully rather than assuming every browser exposes the same File System Access API.

Relative paths get preserved, irrelevant generated or dependency directories get excluded, and secrets that don't need to be there don't get uploaded. The client has to report any exclusion that materially changes the analysis. A local-folder upload is a snapshot, not a live filesystem mount or a continuous watcher.

The server uses **`yauzl`** to stream ZIP entries into a temporary workspace. It enforces compressed and expanded byte limits, an entry-count limit, and a path-depth limit. It validates paths, entry types, decompressed sizes and checksums before passing the workspace to analysis.

### Workspace lifetime

Every analysis gets its own isolated temporary workspace. Source copies, native analyzer output, and parser artifacts are all scoped to that one analysis and get removed on completion, cancellation, timeout, or failure. The response retains deduplicated source excerpts of up to 480 characters plus a truncation marker, within a 512 KiB budget. Exact source locations remain available when the excerpt budget is reached.

Canceling a browser analysis aborts its HTTP request. The server terminates the JS/TS worker or stops the active Git or Docker subprocess before cleaning up. The browser keeps the last successful graph while work runs and uses a request identifier to ignore late results. Retry reruns the same input.

## Source discovery and configuration

Scan supported source extensions and exclude the usual suspects: generated content, version-control metadata, vendored dependency trees, caches, and binary files. Respect recognized source roots and project configuration where it exists. Don't follow symlinks outside the workspace. Keep a warning around whenever exclusion or missing generated sources make resolution incomplete.

Discovery is language-aware. Relevant configuration includes `tsconfig.json`/`jsconfig.json` and `package.json` for JS/TS, Python project/environment configuration, `go.mod`/`go.work` for Go, Maven/Gradle metadata for Java, and compilation databases such as `compile_commands.json` for C/C++. Configuration files are analysis inputs; their presence doesn't create an unrelated dashboard feature.

A file belongs to the graph by its normalized repository-relative path. Absolute temporary workspace paths never appear in graph IDs or API responses.

## Static analysis technologies

### Direct analysis and result protocol

JavaScript and TypeScript use the existing `ts-morph` and TypeScript compiler path. Python uses `ast` for source syntax and Jedi for project-aware resolution. Go uses `go/packages`, `go/parser`, `go/ast`, and `go/types`. Java uses JavaParser and JavaSymbolSolver with an index of parsed package-qualified declarations, JDK types and optional trusted classpath JARs. C and C++ use Clang LibTooling with preprocessor callbacks and semantic AST visitors.

The native tools return one bounded JSON object on stdout. Protocol version 1 names the pinned tool and provides tables for parsed files, package identities, callable declarations, dependency sites, call sites, and diagnostics. Locations identify repository-relative files with zero-based lines and exclusive ends. Java uses UTF-16 columns. The other tools return Unicode code-point columns. Core validates paths, file content hashes, source ranges, declaration identities, output size and row counts, then converts ranges to UTF-16 and aggregates evidence into the existing graph.

Go uses compiler-loaded package identity for imports and file locations for calls. Python and Java use resolved project declarations. Clang uses compiler declaration identities to link definitions across translation units, and compiler language mode to classify headers. Conflicting compiler targets for a call site are reported as ambiguous. Dynamic or virtual dispatch stays unresolved when the analyzer cannot establish the executed target.

## The normalized model

### Graph semantics

Cockpit keeps two user-facing graph projections built from one normalized evidence model:

- A **file/module graph**, where a directed edge `A → B` means A has a statically established dependency on B. For Go and other languages with package imports, the target might be a package node rather than an invented file target. C/C++ headers are valid file targets for include edges.
- A **function-call graph**, where a directed edge `caller → callee` means a qualifying call expression inside `caller` has been semantically tied to `callee`. Same-file calls and cross-file calls use the same representation. These edges represent static analysis, not observed runtime execution.

An import or symbol reference can support the file inspector without implying a function-call edge. A function call doesn't need a textual `import` in the caller's file either; same-file calls, class relationships, and resolvable globals are all examples.

### Canonical entities and evidence

The wire format stores normalized graph entities and evidence. The interfaces below describe the graph model.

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

### Identity and location rules

File IDs come from normalized repository-relative paths. Callable IDs distinguish overloads, methods, and same-name declarations using a stable semantic key and, when needed, the declaration location. A human-readable function name by itself isn't an identifier. IDs have to be deterministic for a given source snapshot and analyzer configuration.

All ranges use one documented internal indexing convention. Language analyzers and editor APIs don't all agree on character offset or byte conventions, so adapters have to normalize these correctly, Unicode and CRLF included. Users see one-based line numbers, while exact source paths stay separate from the shortened labels users actually see.

### Unresolved and ambiguous relationships

Accepted file targets and callable targets produce graph edges. Ambiguous or unresolved call sites go into `unresolved`. An analyzer can identify the declaration of a virtual or interface method while leaving the invoked implementation unknown.

A function-call edge never gets inferred from matching names, an import list, a type annotation, a method reference, a function passed as a callback, or textual substring matching. A constructor invocation can count as a call if its target resolves. Dynamic imports and indirect dispatch only get recorded to the extent the analyzers can support a defensible target.

### Deduplication and provenance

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

## Building the dependencies

### File and module edges

Dependency declarations get identified using syntax plus language-aware resolution. Local project targets resolve through the right compiler or analyzer. The import statement's location, the imported spelling, aliased targets, type-only status, and the source module all get preserved. Repeated declarations between the same file/module endpoints get aggregated, but all the evidence stays.

Third-party package imports can be recorded as explanatory external names without becoming graph nodes by default. Re-exports and aliases resolve through actual symbol bindings, not naive filename or identifier matching. Configuration-dependent edges get qualified when the active build context excludes some possible imports.

### Function and method call edges

For each potential call expression, the enclosing callable gets identified, local or nested functions included, the callee is bound to a declaration using the native analyzer or compiler, the dispatch classified, and a call edge only emitted when the relationship actually holds up.

The caller can live in any directory. Nested functions get their own identities; a call inside a nested function doesn't automatically belong to the outer function. Calls from module-level initialization can stay in the inspection evidence without a fictional function node invented for them. Imported symbols used as values show up as references, not calls.

Different language adapters give different precision: a direct Go function call, a statically resolved Java overload, a Python dynamic attribute call, and a C++ virtual call don't carry the same certainty. Coverage and unresolved diagnostics need to reflect that instead of forcing one universal success label on everything.

### Circular dependencies

Tarjan's algorithm groups strongly connected components in the directed file/module graph. Components with more than one member, and single members with self-dependency edges, are returned in `analysis.cycles`. The file view highlights each component's members and all its internal edges.

Where package nodes are involved, cycles get labeled at the right abstraction level. A package-level cycle never turns into a claim about specific source files without evidence for it.

## Backend and HTTP

### Running the analysis

Node.js and Express handle HTTP and tool orchestration. The native provider uses **`child_process.spawn`** with argument arrays and `shell: false` to run an operator-configured local Docker image pinned by digest or ID. It bounds stdout, stderr, runtime, and concurrent containers and removes the container when analysis is canceled. Native source parsing runs in the container, and core normalizes the response.

Both backend commands can listen without Docker. For native development, `npm -w @cockpit/server run prepare:native` builds or reuses a local image by fingerprint. Set `COCKPIT_ANALYZER_IMAGE` to the printed image ID. Production native analysis uses a trusted local image provisioned and pinned by the operator.

The optional native health probe checks the Linux Docker engine and runs a bounded smoke test with read-only, offline fixtures. Core validates the smoke results with the same protocol reader used for project analysis. Native analysis instead uses a cached Docker and image check, then invokes the tool selected by discovery. Both checks reuse a success for 60 seconds or a failure for five seconds. Analysis reports runtime failures through the affected languages' diagnostics and `failureCode`.

### API shape

The server exposes these API routes.

- `POST /api/analyze` takes a GitHub repository URL.
- `POST /api/analyze-upload` accepts the selected project ZIP.
- `GET /api/health` reports HTTP liveness. `GET /api/health/native` reports native runtime readiness and returns `503` with a diagnostic code when unavailable.
- Each route returns the graph in its original HTTP response, with optional `languageCoverage` entries containing a language, repository-relative root, analyzer, status, and diagnostics.
- File edges can include a dependency kind and source ranges. Go package nodes carry a stable ID, package path, and language. The function graph contains nodes, grouped call sites, unresolved calls, and coverage fields.

### Resource limits and failures

The backend defaults to loopback and same-origin access. HTTP has separate intake and analysis deadlines. Uploads have compressed size, expanded size, entry-count, path-depth and compression-ratio limits. The native provider limits snapshot bytes, file count, time, memory, CPU, processes, and output. Missing prerequisites and invalid or failed analyzer results produce scoped diagnostics so successfully analyzed languages remain available.

## Security and trust

Everything coming from GitHub or an upload is untrusted. Parsing the source is fine; running arbitrary repository code, package lifecycle scripts, Makefiles, Maven/Gradle builds, shell scripts, dependency installers, or compiler plugins is not automatically allowed. Some semantic indexers internally invoke build tools or dependency discovery on their own, so the server needs to know and enforce each adapter's execution prerequisites before calling it.

A publicly reachable shared server can't enable build-capable indexing of untrusted projects without isolation strong enough to survive arbitrary code execution: a hardened sandbox or container with disabled or tightly controlled networking, CPU/memory/process limits, a temporary filesystem, and no host credentials. A temporary directory by itself is not a security sandbox. Without that isolation, build-dependent languages get partial coverage instead of a weaker trust boundary.

The host copies regular files into a private read-only mount, excluding Git metadata and symlinks. It hashes source bytes before analysis and checks the workspace again afterward. Core only accepts evidence at paths with matching host hashes. Containers run offline as an unprivileged user with resource limits. Java uses trusted classpath artifacts. Go disables package drivers, CGO, and downloads. Clang accepts a restricted set of compilation database options and omits plugins, response files and external include paths.

Native languages discovered in the same workspace can run together. A single global queue bounds snapshot preparation and analyzer execution at two operations across requests. Canceled work leaves the queue or waits for its owned container and snapshot to be removed. The result order follows discovery. Each active container has memory, CPU, process and wall-clock limits. The backend cancels in-flight analysis on shutdown. It checks for expired labeled containers at startup and periodically when native analysis is configured.

Python extracts imports from the AST and resolves paths against the discovered modules and declared roots. Java uses the installed JDK parser with annotation processing disabled to index qualified declarations and imports, then uses JavaParser for semantic inspection. Both emit an initial structural record and complete per-file semantic checkpoints. The host accepts a capped prefix through the last complete record on an interruption and checks the same source hashes and locations as a complete analysis. Timeouts come from the host or bounded analyzer passes. Docker's OOM event provides evidence for labeling an external kill as memory exhaustion. A canceled request discards its output.

Java wildcard imports use local identifier matches and carry heuristic provenance. A candidate in the importing module can resolve a duplicate qualified name when the module contains exactly one match. Python imports still carry heuristic provenance, including explicit re-export chains. Both adapters retain completed calls under their existing heuristic provenance. Go and Clang expose the same coverage fields using accepted file rows and verified units. Go also counts concrete targets among inspected call sites. Clang's unit counts cannot express all headers parsed through an include or changes in preprocessor context.

The server validates input before invoking analysis tools. Public error responses use fixed messages and repository-relative diagnostics. Source excerpts can contain sensitive text from the submitted source. Cockpit limits excerpt length and renders excerpts as text. The backend removes its temporary workspaces after analysis, and a saved snapshot can retain the excerpts.

## Client and visualization

### Renderer and layout

React 19, TypeScript, and Vite make up the client, with **Cytoscape.js** as the sole renderer. **`elkjs`** arranges the visible graph in a browser worker, using layered positioning and routed edges. The client owns the worker lifecycle so it can cancel obsolete layouts and fall back to a grid when layout fails.

The client only lays out the visible subgraph, not thousands of hidden nodes. Search and focus run on adjacency indexes built from the normalized graph. Graph rendering is a projection of immutable analysis data; switching a selection never mutates the underlying dependency evidence.

### User interaction

The default view is the file/module graph. Selecting a file highlights its direct dependencies and dependents and opens a compact inspector. Selecting an edge shows the exact import/include statements, the referenced symbols, source lines, and any call evidence. A deliberate switch or expansion action opens the function-call view, scoped to the selected file or function and its neighborhood.

In the function view, node labels show qualified function/method names with short file context. An edge's inspector lists every supporting call site and the resolved target declaration. Clicking can jump to the next caller or callee. You can get back to the file view without losing your place. Search covers files and functions, and clearing the selection gets you back to an uncluttered canvas.

**`shiki`** handles syntax-highlighted, read-only source excerpts if the inspector can't present code clearly on its own. That's a presentation dependency, not a code-analysis component. Source evidence stays accessible even if highlighting fails for some reason.

### Information density

The layout calls for an expansive central canvas with a contextual, collapsible inspector. Ingestion stays visible but compact. No permanent metrics panels, multiple filter categories, architectural badges, or redundant graph engines cluttering things up.

Dependency direction gets explained consistently in the interface: **consumer/caller → supplier/callee**. A large repository should open into a readable, bounded view that can be selectively expanded. A graph that renders every single function isn't automatically useful just because it's technically possible to render it.

## Performance

Parse and semantically index the repository once per analysis job. Build adjacency indexes for incoming and outgoing neighbors, and cache file-to-function and function-to-file associations inside the returned graph or client-derived indexes. Source analysis doesn't get recomputed every time someone clicks around, filters, or opens the inspector.

Source snapshots stay bounded, and the expensive native analyzers run outside the HTTP event loop under concurrency limits. Expensive layout operations can move off the main browser thread if profiling shows interaction stalls. Visible-subgraph extraction, incremental expansion, and evidence aggregation come before reaching for virtualized rendering or a different graph library.

This is built for modest-to-medium repositories, at least for now. Resource limits and explicit partial results beat silently accepting arbitrarily large repositories and dropping relationships without saying so. A graph database or a distributed compute layer isn't on the table unless the repository limits actually in place require one.

## Correctness and testing

### Semantic accuracy

The graph gets validated against hand-verified fixture repositories for each language: same-file calls, cross-folder calls, re-exports, aliases, overloaded methods, nested functions, constructors, type-only references, packages/modules, missing dependencies, and unresolved dynamic calls. Precision (every reported edge is valid) matters more than recall (how many relevant static edges got found), and whatever coverage is missing gets disclosed.

A visual edge has to trace back to at least one source location and a defensible resolution rule. Every displayed file or function node has to link back to a real source entity or an explicitly named package abstraction. The graph should never invent a source file to stand in for a Go package, or mislabel a C header include as a function call.

### Contract and integration testing

Core and server tests cover normalized graph output, adapter compatibility, failed and canceled analysis, and bounded ingestion. Playwright tests cover browser interaction and snapshot handling.

Source ranges get tested with Unicode identifiers, CRLF, comments, aliased imports, and multiple occurrences on one line. Edge aggregation has to preserve every call-site location. Running the same pinned repository and configuration twice should produce stable identities and output ordering.

### Meaningful diagnostics

The reason behind every unresolved relationship or partial analysis needs to be visible: missing build metadata, unsupported syntax, missing dependencies, dynamic dispatch, compiler errors, excluded files, or an analyzer failure. These diagnostics describe analysis coverage, not architectural quality. They belong in the inspector or a small status area, not a separate reporting feature.


See the [snapshot format](docs/SNAPSHOTS.md) for the saved graph envelope and [Security](SECURITY.md) for reporting.
