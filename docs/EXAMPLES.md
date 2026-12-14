# Precomputed examples

Choose **Examples** in the local app or select an example directly in the static demo. The browser downloads the same saved graph in both modes. Search, path queries, impact, source evidence, and export work without the backend.

| Example | Purpose | Files | License | JSON bytes | Gzip bytes |
|---|---|---:|---|---:|---:|
| [p-limit](https://github.com/sindresorhus/p-limit/tree/a8a6fbec4e0e866d6d779b10889bb4f5567e70eb) | An easy first path query and a direct impact example. | 5 | [MIT](https://github.com/sindresorhus/p-limit/blob/a8a6fbec4e0e866d6d779b10889bb4f5567e70eb/license) | 273,385 | 27,978 |
| [ufo](https://github.com/unjs/ufo/tree/f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6) | A small TypeScript library with a resolved dependency graph. | 7 | [MIT](https://github.com/unjs/ufo/blob/f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6/LICENSE) | 166,361 | 18,240 |
| [itsdangerous](https://github.com/pallets/itsdangerous/tree/672971d66a2ef9f85151e53283113f33d642dabd) | Python coverage and heuristic relationships. | 15 | [BSD-3-Clause](https://github.com/pallets/itsdangerous/blob/672971d66a2ef9f85151e53283113f33d642dabd/LICENSE.txt) | 285,372 | 25,997 |
| [es-toolkit source](https://github.com/toss/es-toolkit/tree/b8fdd549a063400a49eb9183340519513fa6586c) | The published library's TypeScript source under src, with tests excluded. | 567 | [MIT](https://github.com/toss/es-toolkit/blob/b8fdd549a063400a49eb9183340519513fa6586c/LICENSE) | 2,503,392 | 212,413 |

The es-toolkit snapshot covers the library source under `src/`, with tests and other repository tooling outside its scope. All 567 TypeScript files were verified. The opening directory overview shows 13 nodes and 27 resolved connections. The underlying graph has 1,307 resolved and zero heuristic file edges. The call graph has 515 resolved call edges and 215 heuristic call edges.

The smaller examples remain useful for quick queries and for seeing the difference between resolved TypeScript results and heuristic Python relationships. Each example carries the license notice from its pinned checkout. The notice stays with the snapshot when it is exported. [Third-party notices](../THIRD_PARTY_NOTICES.md)

## Rebuild the gallery

Set `COCKPIT_ANALYZER_IMAGE` to a compatible pinned local image, then run `npm run snapshots:build` from the repository root. The builder fetches the pinned commits, checks the small corpus graphs, and checks the library snapshot's coverage, size, and opening view. It writes the index and snapshots to `client/public/examples`.

Build the standard frontend with `npm run build` or the static demo with `npm run build:demo` to serve those assets. Gallery generation uses the network and Docker for Python. Opening the shipped examples only requires static files.
