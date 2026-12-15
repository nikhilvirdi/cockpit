<div align="center">
  <h1>Cockpit</h1>
  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/cockpit-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="assets/cockpit-light.svg">
      <img src="assets/cockpit-light.svg" width="240" alt="Cockpit">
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

Cockpit turns source code into interactive dependency and call graphs. Open a public GitHub repository or a local folder to see what depends on what and follow each connection to its source evidence. Start with a directory map, trace a path, see what a change could affect, and save a snapshot to reopen later without re-analyzing.

## Walkthrough

![Directory overview with an open file and its dependencies](assets/overview.jpg)

![Walkthrough of the graph, source evidence, path finder, and impact view](assets/walkthrough.gif)

## Features

- Browse directories, files, packages, and function calls. Inspect imports, includes, and calls at their source locations.
- Find paths between nodes, trace incoming dependencies or callers, and inspect cycles.
- View coverage and skipped files so you can tell where an analyzer had enough information to resolve a relationship.
- Export the graph as SVG or PNG, or save and import a JSON snapshot with the graph, retained evidence, and view state.

## Supported languages

| Language | Support | Analyzer | Docker required |
| --- | --- | --- | --- |
| JavaScript and TypeScript | Stable | ts-morph and the TypeScript compiler | No |
| Python | Stable | Python AST and Jedi | Yes |
| Go | Stable | `go/packages`, `go/ast`, and `go/types` | Yes |
| Java | Experimental | JavaParser and JavaSymbolSolver | Yes |
| C and C++ | Experimental | Clang LibTooling | Yes |

## Quick start

Install Node.js 24, npm, and Git. Docker with Linux containers is optional for JavaScript and TypeScript. Use a current browser to select local folders and render the graphs.

```sh
git clone https://github.com/nikhilvirdi/cockpit.git
cd cockpit
npm ci
npm run start:server
```

In a second terminal in the same directory, run `npm run dev:client` and open the address Vite prints. Choose **GitHub**, paste a public repository URL, and select **Analyze repository**. For source on your machine, choose **Local folder** and select the project directory. To reopen a saved result, choose **Import snapshot**.

For Python, Go, Java, and C or C++, run `npm -w server run prepare:native` with Docker running, set `COCKPIT_ANALYZER_IMAGE` to the image ID printed on the last line, and restart the backend. Without Docker or a compatible image, Cockpit still starts and analyzes JavaScript and TypeScript. Coverage identifies unavailable native analysis in projects that contain other supported languages.

### Hosting

Run `npm run build`, serve `client/dist` from a web server, and forward `/api` on the same origin to `npm run start:server:production`. Check `/api/health` for liveness and `/api/health/native` for analyzer readiness. Set the process environment using [.env.example](.env.example) as a reference for binding, allowed origin, size limits, and timeouts. The backend binds to loopback by default. If you expose the service publicly, put TLS, access controls, and request rate limits in front of it.

## How to read the graph

Follow an edge from the file or function that uses something to the file, package, or function it uses. Select an edge to inspect the source evidence. Overview links can combine several file-level relationships.

- **Resolved** edges have a target identified by the analyzer.
- **Heuristic** edges use incomplete information to infer a target. They appear as dotted lines.
- **Coverage** reports which files were verified, skipped, or excluded by language. Unresolved sites can appear in the details without an edge to a target.

## Tested on real repositories

These runs used the linked revisions and the default analysis limits. Edges are shown as resolved / heuristic. Coverage is verified / eligible files.

| Repository | Source files | Dependency edges | Call edges | Coverage |
| --- | ---: | ---: | ---: | ---: |
| [Nest](https://github.com/nestjs/nest/tree/c127dcfae4ee234ce92e28f61ef94adb29920da7) | 2,231 | 5,815 / 852 | 11,632 / 953 | 1,041 / 2,231 |
| [SQLAlchemy](https://github.com/sqlalchemy/sqlalchemy/tree/079cad92ed1de1419b5681fddd4f71c1adaf4771) | 681 | 0 / 9,853 | 0 / 0 | 4 / 681 |
| [Prometheus](https://github.com/prometheus/prometheus/tree/11b9ca38f0a763b324071b941b8313e9b6d74fef) | 1,034 | 1,701 / 0 | 930 / 16 | 57 / 1,034 |
| [Guava](https://github.com/google/guava/tree/18e64aa41aff1657da4331b312fc1be62ddad929) | 3,213 | 6,110 / 0 | 0 / 1 | 9 / 3,213 |
| [curl](https://github.com/curl/curl/tree/3968b286e4994f682c0d51436775f778b4814e51) | 1,177 | 1,331 / 45 | 0 / 3 | 158 / 1,177 |

## Limitations

Cockpit analyzes source as written. Runtime dispatch, generated code, and dependencies missing from the input can leave relationships unresolved. Native analyzers run without network access. Give Clang a usable compilation database when available. Some native files may only yield partial results when their toolchain or configuration is missing.

GitHub analysis accepts public repositories and does not fetch submodules or Git LFS content. The server limits source sizes and analysis time. Large graphs may need a narrower folder or query scope. Snapshots have a 32 MiB limit and contain project data, including retained source excerpts. Check the contents before sharing one.

## Architecture

![Cockpit component diagram showing inputs, the React client, the Express API, the core, analyzers, and snapshots](assets/architecture.svg)

React renders the graph with Cytoscape and uses ELK for layout. Express prepares a temporary workspace from a shallow Git clone or a ZIP upload and gives it to the analysis core. Native analyzers run with resource limits and a read-only source mount. The browser handles snapshot export and import. Language and Docker logos come from [Devicon](https://github.com/devicons/devicon/tree/v2.18.0).

## Development

Run `npm test` for the core, API, and client unit suites. Run `npm run lint` and `npm run build` to check the source and generate the client assets. For browser tests, install Chromium with `npx playwright install chromium`, then run `npm run test:browser`.

With a native analyzer image configured, run `npm -w server run test:corpus` to check graph counts and coverage against pinned public repositories.

## License and security

Cockpit uses the [MIT license](LICENSE). Report vulnerabilities privately to [nkvir2468@gmail.com](mailto:nkvir2468@gmail.com) or through GitHub private vulnerability reporting if enabled. Include the version or commit, affected component, and enough detail to reproduce the issue. The current `main` branch is supported.
