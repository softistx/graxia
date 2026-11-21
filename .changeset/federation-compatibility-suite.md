---
'@softistx/graxia-federation': patch
---

The subgraph is checked against Apollo's subgraph compatibility suite (`@apollo/federation-subgraph-compatibility` 3.0.1) on every change: its `products` schema is a fixture subgraph, and each case is a spec (`_service`, `@link`, the single, multi-field, composite and repeatable `@key`, `@requires`, `@provides`, `@shareable`, `@tag`, `@override`, `@inaccessible`, `@composeDirective`, `@interfaceObject`). The three required cases (`_service`, `@link`, the single `@key`) run on the federation versions from v2.0 to v2.9, the suite's schema on v2.3 to v2.9, and the directive cases on v2.3, the version the suite links. Federated tracing (`ftv1`) is not supported. The README has the compatibility table.
