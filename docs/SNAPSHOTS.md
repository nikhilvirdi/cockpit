# Cockpit snapshots

Snapshots are UTF-8 JSON files. Unicode escapes preserve non-ASCII source text on decoding. In the export menu, choose **Snapshot JSON** to download the whole analysis result. A GitHub export uses the repository name and the first eight commit characters in its filename. Open it with **Import snapshot** to explore the saved result using the frontend alone.

## Format

| Field | Contents |
|---|---|
| `schemaVersion` | Object with unsigned integer `major` and `minor` fields. |
| `cockpitVersion` | Cockpit release version. |
| `createdAt` | UTC creation time as an ISO 8601 timestamp with milliseconds. |
| `source` | `kind: github` with `url` and the full resolved `commit`, or `kind: upload` with the folder basename in `folder`. |
| `graph` | The normalized analysis result, with source information recorded in the envelope. Contains file and package nodes, dependencies, callables and calls, edge kind and resolution, source ranges, cycles, symbol uses, language coverage and diagnostics, entry points, exclusions, and available source excerpts. |
| `viewState` | Optional `mode` (`overview`, `files`, or `functions`), `focusedNode` ID, and `expandedFolders` as repository-relative directory paths. |
| `credits` | Optional attribution, SPDX license identifier, and the full upstream notice. Gallery snapshots carry these credits when they are exported again. |

Version 1.0 defined the saved analysis. Version 1.1 adds optional view state and credits. Exports larger than 8 MiB use version 1.2 with a compact graph. It interns repeated strings, represents source ranges as tuples, and stores repeated call and diagnostic evidence once. Cockpit reads all three versions. An unsupported major is rejected before the graph is loaded. A newer minor requires a newer reader. Missing view state opens the repository overview. The snapshot stores no local absolute paths, theme, renderer coordinates, or active queries. Paths authored inside the original source can appear in excerpts as text.

The graph is sufficient to browse and query the captured analysis. It is not a source archive or a rerunnable analysis. Cockpit retains up to 480 UTF-16 code units per excerpt, plus a truncation marker, within 512 KiB total. Some covered ranges have only a source location. GitHub locations link to the recorded revision when the user opens them.

## Import validation

The browser rejects files over 32 MiB before reading them. The gzip example reader counts bytes as they are decompressed and cancels the stream once it reaches the limit. Before normalizing a graph, the importer rejects `__proto__`, `constructor` and `prototype` object keys, more than 24 nesting levels, arrays larger than 200,000 entries and envelopes with more than six million values. The compact reader additionally limits the cost of expanding references. The graph rejects duplicate identities and invalid endpoints. It uses the same normalizer as live results, with a strict comparison that rejects records the normalizer would drop or coerce. Excerpts follow the same React text and syntax highlighting path as live excerpts. A failed import keeps the previous result visible. Imported results use the same in-memory graph as live analyses, with no upload or server storage.
