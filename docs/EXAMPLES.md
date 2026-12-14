# Precomputed examples

Choose **Examples** next to GitHub and Local folder. The frontend fetches the selected precomputed snapshot from its static assets. Search, path and impact queries, evidence inspection, and export work without the analysis backend.

| Example | Languages | Files | Attribution and license | JSON bytes | Shipped gzip bytes |
|---|---|---:|---|---:|---:|
| [p-limit](https://github.com/sindresorhus/p-limit/tree/a8a6fbec4e0e866d6d779b10889bb4f5567e70eb) | JavaScript, TypeScript | 5 | Sindre Sorhus, [MIT](https://github.com/sindresorhus/p-limit/blob/a8a6fbec4e0e866d6d779b10889bb4f5567e70eb/license) | 273,094 | 27,750 |
| [ufo](https://github.com/unjs/ufo/tree/f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6) | JavaScript, TypeScript | 7 | Pooya Parsa, [MIT](https://github.com/unjs/ufo/blob/f06c800d0c59f2a4a1b9ba65eb6cb61a84419be6/LICENSE) | 166,214 | 18,184 |
| [itsdangerous](https://github.com/pallets/itsdangerous/tree/672971d66a2ef9f85151e53283113f33d642dabd) | Python | 15 | Pallets, [BSD-3-Clause](https://github.com/pallets/itsdangerous/blob/672971d66a2ef9f85151e53283113f33d642dabd/LICENSE.txt) | 284,625 | 25,838 |

The index lists languages present in discovery. Open Language coverage in a snapshot to see which files were selected and analyzed. Each example includes the complete license notice from its pinned checkout. See [Third-party notices](../THIRD_PARTY_NOTICES.md). The notice stays with the snapshot when exported again.

## Rebuild the gallery

Set `COCKPIT_ANALYZER_IMAGE` to a compatible pinned native image and run `npm run snapshots:build` from the repository root. The builder checks out the same commits as the public repository corpus, checks graph counts, and writes the index and snapshots to `client/public/examples`. Run `npm run build` to copy these assets into the production frontend.

Snapshots above 32 KiB are saved as gzip files. The browser limits both downloaded and decompressed data to 32 MiB before validation. Serve the example assets as static files. Generation needs network access and Docker for Python. Opening a generated example needs only the frontend and its static assets.
