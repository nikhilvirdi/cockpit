# Development guide

Run workspace commands from the repository root. The [README](../README.md) describes local startup. The [environment template](../.env.example) lists configuration defaults. Pass settings through the process environment.

## Builds and tests

- `npm run build` builds core and the standard client. `npm run build:demo` builds a separate static site in `client/dist-demo`. Serve the demo directory with a static file server.
- `npm run test:browser` uses the standard build in `client/dist`. `npm run test:demo` builds the demo and serves it under a nested path with browser API requests blocked.
- `node scripts/smoke-local.js` checks the health and upload endpoints after a build. The server runs without Docker on its executable search path.
- `npm run snapshots:build` regenerates the tracked gallery. Set `COCKPIT_ANALYZER_IMAGE` to a compatible pinned image first. [Gallery examples](EXAMPLES.md)
- The Pages workflow supplies `VITE_QUICK_START_URL` from GitHub workflow context. A local demo build links to the copy of the README it ships.

## Extended tests

Set `COCKPIT_EXTENDED_TESTS=1` to enable optional cases, with the settings below for the cases you want.

| Setting | Enables |
|---|---|
| `COCKPIT_ANALYZER_IMAGE` | Native Chromium cases and the separately invoked repository corpus. |
| `COCKPIT_TEST_ANALYZER_IMAGE` | Native server integration tests. |
| `COCKPIT_TEST_TIMEOUT_IMAGE` | Container deadline and cancellation tests with the timeout fixture image. |
| `COCKPIT_TEST_DISCONNECT_IMAGE` | Request disconnect cleanup with the timeout fixture image. |
| `COCKPIT_LIVE_GITHUB=1` | The Chromium test that fetches a public GitHub repository. |
| `COCKPIT_OVERVIEW_BENCHMARK=1` | A Chromium layout benchmark that also requires the native analyzer image. |

The extended server suite includes a live Git acquisition failure check. Use a Linux Docker engine and supply immutable image IDs or digests. The [nightly workflow](../.github/workflows/native.yml) shows how the fixture is built. `COCKPIT_BROWSER_CHANNEL` is optional and selects an installed browser instead of Playwright's bundled Chromium.

## Workspace commands

Run `npm -w <workspace> run <command>` for a workspace script.

| Workspace | Commands |
|---|---|
| `core` | `build` compiles the library. `test` runs core fixtures. `test:run` analyzes a project path passed after `--` and accepts `--output`. With no path it analyzes the core workspace. |
| `server` | `dev` starts the development backend and `predev` builds core first. `start` serves existing output. `prepare:native` builds or locates the local native image. `test` runs server tests. `test:corpus` checks pinned public repositories. |
| `client` | `dev` starts Vite. `build` and `build:demo` build the two modes. `lint` runs Oxlint. `test` runs unit tests. `test:browser` runs standard browser tests. `test:demo` tests an existing demo build. `preview` serves the standard production build. |

At the root, `npm run start:server` starts the development backend, `npm run start:server:production` uses existing core output, and `npm run dev:client` starts the frontend.
