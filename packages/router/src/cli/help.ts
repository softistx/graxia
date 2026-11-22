export const HELP = `graxia-router: serve, compose and check a federated supergraph

Usage
  graxia-router start    [--config <path>]
  graxia-router dev      [--config <path>]
  graxia-router compose  [--config <path>] [--out <file>] [--check <previous.graphql>]
  graxia-router check    [--config <path>]
  graxia-router --help | --version

Commands
  start     Starts the router from the config, with /healthz and /readyz.
            SIGINT and SIGTERM stop it after the requests in flight drain.
  dev       Runs the subgraph commands, composes, serves the router and
            recomposes when the SDL changes. Composition errors print and go
            out on the dev event stream. Not for production.
  compose   Composes the config's subgraphs and prints the supergraph SDL,
            or writes it to --out. With --check it compares the result with
            the previous supergraph and exits 1 on a breaking change.
  check     Validates the config and composes the supergraph without
            starting a server.

Config
  graxia-router.config.ts, .js or .mjs in the working directory, or --config.
  Its default export is defineRouterConfig({ ... }).

Exit codes
  0  ok
  1  a check or the composition failed (a breaking change included)
  2  a usage or config error
`;
