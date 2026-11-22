---
'@softistx/graxia': minor
---

`sortByEnforce` is exported: the order core gives a plugin list (`enforce: 'pre'` first, then the others, then `'post'`, the order of the list kept inside a group), for a package that adds stages of its own to the host's plugins, such as a package built on graxia that runs its own phases over them.
