---
'@softistx/graxia': patch
---

`sortByEnforce` is exported: the order core gives a plugin list (`enforce: 'pre'` first, then the others, then `'post'`, the order of the list kept inside a group), for a package that adds stages of its own to the host's plugins, as `@softistx/graxia-router` does for its phases.
