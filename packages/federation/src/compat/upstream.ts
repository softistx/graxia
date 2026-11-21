/**
 * The official suite this folder mirrors (see ./NOTICE). Constants only, so a
 * script can read the pin without loading the fixture. On a new version of the
 * suite: copy its `products.graphql` again, port what changed in its
 * `src/tests`, and change these.
 */
export const UPSTREAM_SUITE = '@apollo/federation-subgraph-compatibility@3.0.1';

/** The federation version the suite's schema links. */
export const UPSTREAM_VERSION = 'v2.3';

/** The ports the suite's own supergraph takes: Apollo Router, the users and inventory subgraphs, the router's health check. */
export const UPSTREAM_PORTS: readonly number[] = [4000, 4002, 4003, 8088];
