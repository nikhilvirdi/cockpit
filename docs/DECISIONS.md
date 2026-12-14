# Design decisions

## Scope

Cockpit is a local dependency explorer. It answers specific questions about relationships in a source tree and shows the source locations behind those relationships. The static demo distributes precomputed examples. It has no analysis service.

- **Accounts and hosted analysis.** Running a hosted analyzer would require operational controls for untrusted workloads, data retention, abuse, and tenant isolation. Local operation gives the operator control over where source is processed.
- **Server-side storage and share links.** The backend discards temporary analysis workspaces. Persistent links would require a service to store graphs and potentially sensitive source excerpts. Exported snapshots let people decide when and where to share an analysis.
- **Private repositories.** Analyze an already checked-out local folder. This keeps credentials with the user's Git tooling and avoids granting Cockpit access to a GitHub account or token.
- **Shared Go module cache.** A shared cache introduces mutable state across analyses and makes results depend on the operator's cache contents. A local checkout can supply vendored modules. The analyzer can then inspect the same declared inputs each time without network access.
- **Call-edge differences.** A change in an edge can come from analyzer coverage, build configuration, or a real source change. Cockpit keeps one analysis in view at a time. Snapshots retain the individual results for later inspection.
- **Additional languages.** A language needs a workable source and semantic model, bounded execution, and fixtures that make regressions visible. The existing analyzers take priority.
- **AI explanations.** The inspector shows the source range, relationship kind, and provenance. Those are the evidence users can verify against the checkout.

## Tradeoffs

**Offline, read-only native analyzers.** Containers have no network or repository credentials. Source mounts and container roots are read-only. That makes acquisition and execution easier to reason about, at the cost of incomplete coverage when build outputs, platform headers, module dependencies, or trusted classpaths are unavailable.

**Structural and semantic analysis.** Structure covers relationships available from declarations, imports, and includes. Semantic verification requires more context and computation. An analyzer can finish useful structural work even when memory or time limits prevent a full semantic pass. Coverage exposes both outcomes where the analyzer provides them.

**Resolved and heuristic evidence.** Resolved edges have a target established by the analyzer. Heuristic edges use a documented inference, such as a workspace alias or structural lookup. The graph records the distinction so the inspector and path finder can show it. Unresolved sites remain diagnostic evidence outside the edge set.

**Client-side snapshots.** A versioned snapshot contains the graph, coverage, the saved view when present, and a bounded set of excerpts. The browser can search, trace paths, and inspect impact without re-running analysis. The file records the analysis at a particular revision and may carry sensitive text. Size and validation limits keep imports bounded.
