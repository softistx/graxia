---
'@softistx/graxia': patch
'@softistx/graxia-envelop': patch
'@softistx/graxia-federation': patch
'@softistx/graxia-graphiql': patch
'@softistx/graxia-mcp': patch
'@softistx/graxia-redis': patch
'@softistx/graxia-router': patch
---

The shipped docs no longer link to the repository, which is private: a link across packages is the path `node_modules/@softistx/<pkg>/docs/...`, an issue is plain text such as "graxia#225", and the host example is inlined in core's HTTP guide. `CHANGELOG.md` now ships in each tarball, so the plugin reads it from `node_modules`.
