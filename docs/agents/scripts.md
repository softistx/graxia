# Scripts

## Scripts

- `bun run changeset:status` compares against `origin/develop`; set `CHANGESET_BASE`
  to compare against another base, e.g. `CHANGESET_BASE=origin/feat/m1-http-core bun run changeset:status`
  from a slice branch of an integration branch.

- `bun run conformance:subgraph` runs Apollo's official subgraph compatibility suite
  (`fedtest pm2 --failOnRequired`, pinned by `UPSTREAM_SUITE` in `packages/federation/src/compat/upstream.ts`)
  against the `products` fixture subgraph of `packages/federation/src/compat`. It is not in the PR bar and has
  no workflow: it runs in the daily full pass, after `bun run build`. It needs Node 24 or later, npm 11.6 or
  later and `APOLLO_ELV2_LICENSE=accept` (Rover downloads Apollo Router and composition, Elastic License 2.0;
  the script never sets it), fetches the suite with `npx` (no dependency here, no Docker) and uses ports 4000,
  4002, 4003 and 8088 beside the fixture's 4001 (`PORT`); `--serve` only serves the fixture. The pin fixes the
  suite, and by default the composition (2.15.1) and the router (2.16.1) it runs; what floats is its npm
  dependencies (Rover, PM2, Jest), which resolve at run time.
  PM2 runs with a short `PM2_HOME` (`p`) in the run's temporary directory (macOS caps a socket path at 104 characters), never the user's; the run stops after ten minutes
  and cleans up on SIGINT and SIGTERM. The bar runs the port instead:
  `packages/federation/src/compat/*.test.ts` (the fixture and its MIT notice, `compat/NOTICE`, are copied from
  the suite). On a new version of the suite, copy its `products.graphql`, port what changed in its
  `src/tests`, and move `UPSTREAM_SUITE` and the README's compatibility table.
