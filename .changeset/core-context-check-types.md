---
'@softistx/graxia': minor
---

The types of the options check are exported: `NeededContext`, `RequireContext`, `RequirePluginContext` and `NoPlugins`. A function that wraps `createGraxia` and takes its options (as `createRouter` does) can apply the same check to its own parameter, so a plugin or a schema that needs a context key nobody provides stays a type error at the wrapper's call site. Types only; nothing changes at run time.
