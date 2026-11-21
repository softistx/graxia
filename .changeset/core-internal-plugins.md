---
'@softistx/graxia': minor
---

`createGraxia` gains `internalPlugins`, for a package that builds its own server on graxia and takes `plugins` from its host: these plugins run after every plugin of `plugins` in each stage (their after-hooks and `onDispose` first), are not listed in `setup({ plugins })`, and their names are not checked for duplicates, so they never collide with a host plugin's. The context an internal plugin requires is not checked at compile time. `SetupApi.plugins` lists the `plugins` option only, as before for an application.
