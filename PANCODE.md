# Keepindex

Keepindex is a TypeScript/Node.js project. Private search on your computer. Your choice of AI.

<!-- Fleet workers get Conventions, Tests, Gotchas, Git or release, and Docs or prose rules in every path; other rules reach the workers that touch a path they cite. -->

## Hard invariants

1. `permitsLocalApiRequest` in `server/local-service-policy.ts` refuses a request when the target is not loopback, when the Host header does not match, when `sec-fetch-site` is cross-site, or when the Origin is not loopback. Keep every one of these checks: CORS headers alone do not stop foreign browser writes.
2. `requireLocalSearchEndpoint` in `server/local-service-policy.ts` requires `SEARXNG_URL` to be a same-machine HTTP(S) endpoint with no credentials, no query and no fragment. The service names in `INFERENCE_SERVICES` mean this installation's Docker services, never LAN peers.
3. `server/inference-endpoint-policy.ts` forbids redirects (`LOCAL_INFERENCE_REDIRECT_POLICY` is `'error'`), credentials in URLs, and a query or fragment in inference URLs. Do not loosen this policy: it stops a local endpoint from redirecting a prompt to the web.
4. `resolveKeepIndexUrl` in `pancode/server.mjs` refuses any `KEEPINDEX_URL` that is not loopback. That file is a bundle built from `cli/` by `bun run plugin:build`, so change the code in `cli/` and rebuild it; do not edit the bundle by hand.

## Tests

- `bun run test` runs only the `server`, `src`, `cli` and `shared` directories. Put regression tests there as `*.test.ts`. The tests in `e2e/` run only through `bun run test:e2e`. Test fixtures go under `test-results/tmp` in the checkout, or under `KEEPINDEX_TEST_TMPDIR` when set, which must be under `/home` or `/mnt`.
- `bun run typecheck` (`tsc -b`) uses two configs. `tsconfig.node.json` includes `vite.config.ts`, `server/**/*.ts`, `e2e/**/*.ts`, `scripts/**/*.ts`, `cli/**/*.ts` and `shared/**/*.ts`, and excludes only `server/**/*.test.ts`. `tsconfig.app.json` includes `src`, `shared` and `server/providers/contract.ts`, and excludes `src/**/*.test.ts`. So test files under `cli/`, `shared/`, `scripts/` and `e2e/` are type-checked and must pass `tsc -b`; only `server/` and `src/` tests are skipped.

## Gotchas

- Bun auto-loads the repo's `.env` from the working directory, so anything started from the checkout (server, scripts, doctor) picks up `LLM_URL`, `LLM_API_KEY` and the other variables there. Run scratch servers from a directory without that `.env`, or override those variables.

- Run `bun run dev:setup` before any `docker compose` command in a development checkout. Every clone shares the Compose project name `keepindex`, so without it `docker compose up` replaces the containers of the installed KeepIndex.
- `website/keepindexing` is a separate npm project. Follow `website/keepindexing/AGENTS.md` when working there.
- After changing brand assets under `assets/brand/`, verify them with `bun run brand:check`.

## Conventions

- `tsconfig.app.json` type-checks `src`, `shared` and only `server/providers/contract.ts` from the server. Keep Node-only imports out of `server/providers/contract.ts`.
- Save policy that both the browser preview and server enforcement use belongs in `shared/library-policy.ts`.

## Agent context interop

Bootstrap scanned 1 sibling context source: `website/keepindexing/AGENTS.md`. Run `pancode context init --adopt` to refresh the managed provenance section when those sources change.

## Verification expectations

`.github/workflows/ci.yml` runs `bun run typecheck`, `bun run test`, `bunx playwright install --with-deps chromium`, `bun run test:e2e --workers=2 --reporter=line`, `npm run check`, `npm run build` on `push`, `pull_request`, `workflow_dispatch`. These are workflow steps, not authorization to expand the current task. Available static checks: `bun run typecheck`. Build command: `bun run build`; rebuild when the selected validation consumes compiled output. Declared test command: `bun run test`. Exact package.json#scripts.test: `bun test server src cli shared`. Other test scripts have separate selection; check which command runs a test before claiming coverage. Choose checks relevant to the change within the user-authorized scope and authored project policy. `verify` can run declared checks; an authorized command it cannot run can be executed through `bash`.
