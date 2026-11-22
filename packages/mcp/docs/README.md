# @softistx/graxia-mcp documentation

- [Getting started](./guide/getting-started.md): install, mount, connect a client, host context.
- [Tools](./guide/tools.md): `graphql_schema`, `graphql_query`, `graphql_mutate`, results and errors.
- [Persisted operations as typed tools](./guide/operations.md): `operations`, descriptions, the input and output schemas, `genericTools`.
- [OAuth resource server](./guide/auth.md): `auth`, the metadata, scopes and step-up, `mcpAuth()`.
- Over a federation (`node_modules/@softistx/graxia-router/docs/guide/mcp.md`): `routerMcp` serves the router's supergraph with these tools and rebuilds them when it changes.
- [Security](./guide/security.md): authentication, `can`, the Origin and Host checks, CORS, body size, trusted documents.
- [Troubleshooting](./troubleshooting.md): every error message and code, with its fix; the ones of `auth` are in [troubleshooting auth](./troubleshooting-auth.md).
- [Roadmap](./roadmap.md): what is coming.
