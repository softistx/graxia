---
'@softistx/graxia-router': patch
---

The router is checked on every change against Hive's federation gateway audit (`@graphql-hive/federation-gateway-audit` 0.0.3, The Guild's open suite, not an official Apollo one): a router is built over each suite's supergraph and its answers are compared as the audit's own runner compares them. It passes 194 of the 199 cases of the 46 suites. The five it does not pass are listed with their reason: `corrupted-supergraph-node-id` (2 cases) and `non-resolvable-interface-object` (1 case), where the audit expects `data: null` for the whole response when a field cannot be planned and the router nulls that field only, and `partial-union-complex` (2 cases), where the field of a union member is returned below a shareable path and the audit expects `null`. The README has the compatibility table.
