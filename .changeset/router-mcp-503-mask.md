---
'@softistx/graxia-router': patch
---

`routerMcp`'s 503 body no longer carries the cause's message under `maskErrors` (the router default): the client reads a generic line with the typed `data.code` and `data.fix`, and the detail goes to `onError`, as before. An unmasked router (`maskErrors: false`, `graxia-router dev`) keeps the detailed message.
